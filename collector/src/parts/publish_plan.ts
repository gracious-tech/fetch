
import {createHash, randomBytes} from 'node:crypto'
import {appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'

import {z} from 'zod'

import {blob_sizes, changed_paths, ensure_repo_root, list_tree, read_blobs, resolve_commit,
    uncommitted_paths} from './git.js'
import {concurrent, type_from_path, validate} from './utils.js'


// Where plans, the publish log, lock and caches are kept (relative to the collection dir)
export const PUBLISH_DIR = '.publish'

// The dist dir, which must be a git repo (only committed content is ever published)
const DIST_REPO = 'dist'

// Categories whose resources are listed in the manifest by id
const MANIFEST_CATEGORIES = ['bibles', 'glosses', 'notes'] as const

// Keys whose contents are generated at publish time rather than being dist files
const MANIFEST_KEY = 'manifest.json'
const LEGACY_MANIFEST_KEY = 'bibles/manifest.json'  // For clients < 1.1.0
const INDEX_KEY = '_dynamic_index.html'  // Served by CloudFront for all missing paths
const GENERATED_KEYS = [MANIFEST_KEY, LEGACY_MANIFEST_KEY, INDEX_KEY]

// Max number of paths per invalidation (AWS allows at most 15 wildcards in progress)
const MAX_INVALIDATIONS = 15

// Files per batch when reading blobs from git (to bound memory use)
const BLOB_BATCH = 200


// The server storing the collection, as needed for publishing
export interface Remote {
    // Map of every key starting with the prefix to the MD5 of its contents ('' if unknown)
    list(prefix:string):Promise<Map<string, string>>
    // Names of the immediate subdirs of the given dir (e.g. 'bibles' -> ['eng_bsb', ...])
    list_dirs(dir:string):Promise<string[]>
    // Contents of the given key, or null if it doesn't exist
    get(key:string):Promise<string|null>
    put(key:string, body:Buffer|string, type:string):Promise<void>
    delete(keys:string[]):Promise<void>
    invalidate(paths:string[]):Promise<void>
    // HTML of the page served for paths that don't exist (an API-powered dir listing)
    dynamic_index():string
}


// A file to upload (`blob` is null for generated content such as the minified manifest)
const plan_upload = z.strictObject({
    key: z.string(),
    blob: z.string().nullable(),
    md5: z.string(),
    size: z.number(),
    server_md5: z.string().nullable(),  // What the server had when planned (null if absent)
})

// A plan to make the server match the dist repo's commit for the given scope
const publish_plan = z.strictObject({
    id: z.string(),
    created: z.string(),
    commit: z.string(),
    scope: z.array(z.string()),
    prefixes: z.array(z.string()),  // Server prefixes listed (to recheck when applying)
    uploads: z.array(plan_upload),
    deletes: z.array(z.strictObject({key: z.string(), server_md5: z.string()})),
    unchanged: z.number(),
    invalidations: z.array(z.string()),
    warnings: z.array(z.string()),
})

export type PlanUpload = z.infer<typeof plan_upload>
export type PublishPlan = z.infer<typeof publish_plan>

// Options for what a plan should cover
export interface PlanScope {
    patterns:string[]  // Paths (dirs or files) or globs, relative to dist
    since?:string  // Also include every file changed in dist commits since this revision
    all?:boolean  // Cover everything
}

// What to publish for a key: a committed blob or generated contents
interface LocalItem {
    blob:string|null
    body?:string
}


// Regex for a glob where `*` and `?` don't cross dirs, `**` does and `**/` may match no dirs
// NOTE Own implementation as path.matchesGlob() needs a recent Node and was experimental
function glob_regex(glob:string):RegExp{
    const source = glob.split(/(\*\*\/|\*\*|\*|\?)/).map(part => {
        const wildcards:Record<string, string> = {'**/': '(?:.*/)?', '**': '.*', '*': '[^/]*',
            '?': '[^/]'}
        return wildcards[part] ?? part.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    }).join('')
    return new RegExp(`^${source}$`)
}


// Test whether a key is within the scope of the given patterns ('' matches everything)
export function scope_matcher(patterns:string[]):(key:string)=>boolean{
    const tests = patterns.map(pattern => {
        if (pattern === ''){
            return () => true
        }
        if (/[*?]/.test(pattern)){
            const regex = glob_regex(pattern)
            return (key:string) => regex.test(key)
        }
        return (key:string) => key === pattern || key.startsWith(`${pattern}/`)
    })
    return key => tests.some(test => test(key))
}


// Server prefixes that together list every key a pattern could match
// NOTE Limited to two segments (e.g. "bibles/eng_bsb/") so listing fans out per resource
export function list_prefixes(patterns:string[]):string[]{
    const prefixes = patterns.map(pattern => {
        const glob_index = pattern.search(/[*?]/)
        const static_part = glob_index === -1 ? pattern
            : pattern.slice(0, pattern.lastIndexOf('/', glob_index) + 1)
        const segments = static_part.split('/')
        return segments.length > 2 ? `${segments.slice(0, 2).join('/')}/` : static_part
    })
    // Drop prefixes already covered by a shorter one
    const unique = [...new Set(prefixes)].sort((a, b) => a.length - b.length)
    return unique.filter((prefix, i) => !unique.slice(0, i).some(other => prefix.startsWith(other)))
}


// Fewest CloudFront paths that cover all the changed keys
export function invalidation_paths(keys:string[]):string[]{
    if (keys.length <= MAX_INVALIDATIONS){
        return keys.map(key => `/${key}`)
    }
    // Try wildcards per resource dir (e.g. /bibles/eng_bsb/*), then per category
    for (const depth of [2, 1]){
        const paths = new Set(keys.map(key => {
            const segments = key.split('/')
            return segments.length > depth ? `/${segments.slice(0, depth).join('/')}/*` : `/${key}`
        }))
        if (paths.size <= MAX_INVALIDATIONS){
            return [...paths].sort()
        }
    }
    return ['/*']
}


// MD5 hex digest of contents
function md5(contents:Buffer|string):string{
    return createHash('md5').update(contents).digest('hex')
}


// MD5s of the given blobs, cached by blob hash (as blobs never change)
function blob_md5s(hashes:string[]):Map<string, string>{
    const cache_path = join(PUBLISH_DIR, 'md5_cache.json')
    let cache:Record<string, string> = {}
    try {
        cache = z.record(z.string(), z.string())
            .parse(JSON.parse(readFileSync(cache_path, 'utf8')))
    } catch {
        // Missing or corrupt cache is simply rebuilt
    }
    const missing = [...new Set(hashes)].filter(hash => !(hash in cache))
    for (let i = 0; i < missing.length; i += BLOB_BATCH){
        for (const [hash, contents] of read_blobs(DIST_REPO, missing.slice(i, i + BLOB_BATCH))){
            cache[hash] = md5(contents)
        }
    }
    if (missing.length){
        mkdirSync(PUBLISH_DIR, {recursive: true})
        writeFileSync(cache_path, JSON.stringify(cache))
    }
    return new Map(hashes.map(hash => [hash, cache[hash]!]))
}


// Resource ids per manifest category in a manifest's JSON
function manifest_ids(json:string, label:string):Record<string, Set<string>>{
    const resources = z.record(z.string(), z.unknown())
    const parsed = validate(JSON.parse(json),
        z.object({bibles: resources, glosses: resources, notes: resources}), label)
    return Object.fromEntries(MANIFEST_CATEGORIES.map(
        category => [category, new Set(Object.keys(parsed[category]))]))
}


// List every key under the given prefixes, merged into one map
async function list_all(remote:Remote, prefixes:string[]):Promise<Map<string, string>>{
    const merged = new Map<string, string>()
    for (const prefix of prefixes){
        for (const [key, value] of await remote.list(prefix)){
            merged.set(key, value)
        }
    }
    return merged
}


// Work out what publishing the given scope of dist's HEAD commit would change on the server
// NOTE Content comes from git (never the working tree), so other sessions' uncommitted changes
//      can't be published, even when they're mid-way through rewriting the same files
export async function create_plan(remote:Remote, scope:PlanScope):
        Promise<{plan:PublishPlan, errors:string[]}>{
    ensure_repo_root(DIST_REPO)
    const commit = resolve_commit(DIST_REPO, 'HEAD')
    const patterns = scope.all ? [''] : scope.patterns.map(p => p.replace(/^\.?\/+|\/+$/g, ''))
    if (scope.since && !scope.all){
        patterns.push(...changed_paths(DIST_REPO, resolve_commit(DIST_REPO, scope.since), commit))
    }
    if (!patterns.length){
        throw new Error("Nothing in scope (give paths/globs, --since or --all)")
    }
    const in_scope = scope_matcher(patterns)
    const errors:string[] = []
    const warnings:string[] = []

    // Committed files in scope (dot files such as .gitignore are not collection resources)
    const tree = list_tree(DIST_REPO, commit)
    const local = new Map<string, LocalItem>()
    for (const [key, blob] of tree){
        if (in_scope(key) && key !== MANIFEST_KEY && !key.split('/').some(s => s.startsWith('.'))){
            local.set(key, {blob})
        }
    }

    // Generated content (both manifests come from the committed manifest)
    const manifest_blob = tree.get(MANIFEST_KEY)
    const manifest_json = manifest_blob
        ? read_blobs(DIST_REPO, [manifest_blob]).get(manifest_blob)!.toString('utf8') : null
    if (in_scope(MANIFEST_KEY)){
        if (manifest_json){
            const minified = JSON.stringify(JSON.parse(manifest_json))
            local.set(MANIFEST_KEY, {blob: null, body: minified})
            local.set(LEGACY_MANIFEST_KEY,
                {blob: null, body: minified.replace('"bibles":{', '"translations":{')})
        } else {
            errors.push(`${MANIFEST_KEY} is in scope but isn't committed`)
        }
    }
    if (in_scope(INDEX_KEY)){
        local.set(INDEX_KEY, {blob: null, body: remote.dynamic_index()})
    }

    // Compare with the server
    const prefixes = scope.all ? [''] : list_prefixes(patterns)
    const listed = await list_all(remote, prefixes)
    const server = new Map([...listed].filter(([key]) => in_scope(key)))
    const blob_hashes = [...local.values()].flatMap(item => item.blob ? [item.blob] : [])
    const md5s = blob_md5s(blob_hashes)
    const uploads:PlanUpload[] = []
    let unchanged = 0
    for (const [key, item] of [...local].sort(([a], [b]) => a.localeCompare(b))){
        const local_md5 = item.blob ? md5s.get(item.blob)! : md5(item.body!)
        const server_md5 = server.get(key) ?? null
        if (server_md5 === local_md5){
            unchanged += 1
            continue
        }
        const size = item.blob ? 0 : Buffer.byteLength(item.body!)
        uploads.push({key, blob: item.blob, md5: local_md5, size, server_md5})
    }
    // Generated keys are never deleted (they may be in scope without being generated this time)
    const deletes = [...server].filter(([key]) => !local.has(key) && !GENERATED_KEYS.includes(key))
        .map(([key, server_md5]) => ({key, server_md5})).sort((a, b) => a.key.localeCompare(b.key))

    // Record committed blobs' sizes (to show how much will be uploaded)
    const sizes = blob_sizes(DIST_REPO, uploads.flatMap(upload => upload.blob ? [upload.blob] : []))
    for (const upload of uploads){
        if (upload.blob){
            upload.size = sizes.get(upload.blob)!
        }
    }

    // Ensure the manifest and the resources on the server will agree after publishing
    const uploads_manifest = uploads.some(upload => upload.key === MANIFEST_KEY)
    const server_manifest = uploads_manifest ? manifest_json : await remote.get(MANIFEST_KEY)
    const post_manifest = server_manifest ? manifest_ids(server_manifest,
        uploads_manifest ? MANIFEST_KEY : `server's ${MANIFEST_KEY}`) : null
    const deleted_keys = new Set(deletes.map(item => item.key))
    for (const category of MANIFEST_CATEGORIES){
        const ids = new Set(await remote.list_dirs(category))
        const in_category = (key:string) => key.startsWith(`${category}/`)
            && key.split('/').length > 2
        // Resources being created or entirely removed by this plan
        for (const upload of uploads.filter(upload => in_category(upload.key))){
            ids.add(upload.key.split('/')[1]!)
        }
        const deleted_ids = new Set(deletes.filter(d => in_category(d.key))
            .map(d => d.key.split('/')[1]!))
        for (const id of deleted_ids){
            const prefix = `${category}/${id}/`
            const remaining = [...listed.keys()].some(key => key.startsWith(prefix)
                && !deleted_keys.has(key))
            const uploading = uploads.some(upload => upload.key.startsWith(prefix))
            if (!remaining && !uploading){
                ids.delete(id)
            }
        }
        if (!post_manifest){
            continue
        }
        for (const id of post_manifest[category]!){
            if (!ids.has(id)){
                errors.push(`Manifest lists ${category}/${id} but it wouldn't be on the server`)
            }
        }
        const uploaded_ids = new Set(uploads.filter(upload => in_category(upload.key))
            .map(upload => upload.key.split('/')[1]!))
        for (const id of ids){
            if (post_manifest[category]!.has(id)){
                continue
            }
            if (uploaded_ids.has(id)){
                errors.push(`Uploading ${category}/${id} but the manifest doesn't list it`)
            } else {
                warnings.push(`${category}/${id} is on the server but not in the manifest`
                    + ` (include it in the scope to delete it)`)
            }
        }
    }

    // Note uncommitted work in scope, as it won't be included
    const uncommitted = uncommitted_paths(DIST_REPO).filter(in_scope)
    if (uncommitted.length){
        warnings.push(`${uncommitted.length} uncommitted file(s) in scope won't be published`
            + ` (e.g. ${uncommitted.slice(0, 3).join(', ')})`)
    }

    const plan:PublishPlan = {
        id: `${new Date().toISOString().replace(/[:.]/g, '-')}_${randomBytes(3).toString('hex')}`,
        created: new Date().toISOString(),
        commit,
        scope: scope.all ? ['--all'] : [...scope.patterns,
            ...(scope.since ? [`--since ${scope.since}`] : [])],
        prefixes,
        uploads,
        deletes,
        unchanged,
        invalidations: invalidation_paths([...uploads, ...deletes].map(item => item.key)),
        warnings,
    }
    return {plan, errors}
}


// Path of a saved plan
export function plan_path(id:string):string{
    return join(PUBLISH_DIR, 'plans', `${id}.json`)
}


// Save a plan for later review and application
export function save_plan(plan:PublishPlan):string{
    const path = plan_path(plan.id)
    mkdirSync(join(PUBLISH_DIR, 'plans'), {recursive: true})
    writeFileSync(path, JSON.stringify(plan, null, 4))
    return path
}


// Load a saved plan by its id or path
export function load_plan(id_or_path:string):PublishPlan{
    const path = id_or_path.endsWith('.json') ? id_or_path : plan_path(id_or_path)
    return publish_plan.parse(JSON.parse(readFileSync(path, 'utf8')))
}


// Run a task while holding the publish lock, so only one publish can be applied at a time
async function with_lock<T>(task:()=>Promise<T>):Promise<T>{
    const lock_path = join(PUBLISH_DIR, 'lock')
    mkdirSync(PUBLISH_DIR, {recursive: true})
    try {
        writeFileSync(lock_path, String(process.pid), {flag: 'wx'})
    } catch {
        const pid = parseInt(readFileSync(lock_path, 'utf8'))
        // Signal 0 only tests for the process (EPERM means it exists but belongs to another user)
        let alive = true
        try {
            process.kill(pid, 0)
        } catch (error){
            alive = (error as NodeJS.ErrnoException).code === 'EPERM'
        }
        if (alive){
            throw new Error(`Another publish (pid ${pid}) is in progress`)
        }
        // Left by a process that died, so take it over
        writeFileSync(lock_path, String(process.pid))
    }
    try {
        return await task()
    } finally {
        rmSync(lock_path, {force: true})
    }
}


// Apply a saved plan, first confirming neither dist nor the server changed since it was made
export async function apply_plan(remote:Remote, plan:PublishPlan, allow_delete:boolean):
        Promise<void>{
    if (plan.deletes.length && !allow_delete){
        throw new Error(`Plan deletes ${plan.deletes.length} file(s) from the server, so needs`
            + ` --allow-delete (only once the deletions have been approved)`)
    }
    ensure_repo_root(DIST_REPO)
    await with_lock(async () => {

        // Abort if newer commits changed any planned file (else would publish outdated content)
        const head = resolve_commit(DIST_REPO, 'HEAD')
        const planned_keys = new Set([...plan.uploads, ...plan.deletes].map(item => item.key))
        const changed = changed_paths(DIST_REPO, plan.commit, head)
            .filter(key => planned_keys.has(key))
        if (changed.length){
            throw new Error(`${changed.length} planned file(s) changed in dist since the plan`
                + ` (e.g. ${changed.slice(0, 3).join(', ')}), so create a new plan`)
        }

        // Abort if the server changed since the plan (e.g. another session published)
        const server = await list_all(remote, plan.prefixes)
        const moved = [...plan.uploads, ...plan.deletes]
            .filter(item => (server.get(item.key) ?? null) !== item.server_md5)
        if (moved.length){
            throw new Error(`${moved.length} planned file(s) changed on the server since the plan`
                + ` (e.g. ${moved.slice(0, 3).map(item => item.key).join(', ')}),`
                + ` so create a new plan`)
        }

        // Upload resources first and the manifest last, so it never lists missing resources
        const generated = await regenerate(remote, plan)
        const is_manifest = (key:string) => key === MANIFEST_KEY || key === LEGACY_MANIFEST_KEY
        const blob_uploads = plan.uploads.filter(upload => upload.blob)
        for (let i = 0; i < blob_uploads.length; i += BLOB_BATCH){
            const batch = blob_uploads.slice(i, i + BLOB_BATCH)
            const blobs = read_blobs(DIST_REPO, batch.map(upload => upload.blob!))
            await concurrent(batch.map(upload => () =>
                put_verified(remote, upload, blobs.get(upload.blob!)!)))
            console.info(`Uploaded ${Math.min(i + BLOB_BATCH, blob_uploads.length)}`
                + `/${blob_uploads.length} file(s)`)
        }
        const generated_uploads = plan.uploads.filter(upload => !upload.blob)
            .sort((a, b) => Number(is_manifest(a.key)) - Number(is_manifest(b.key)))
        for (const upload of generated_uploads){
            await put_verified(remote, upload, generated.get(upload.key)!)
        }

        // Delete only after the manifest no longer lists what's being removed
        if (plan.deletes.length){
            await remote.delete(plan.deletes.map(item => item.key))
            console.info(`Deleted ${plan.deletes.length} file(s)`)
        }

        if (plan.invalidations.length){
            await remote.invalidate(plan.invalidations)
        }

        // Record what was published, then retire the plan
        appendFileSync(join(PUBLISH_DIR, 'log.jsonl'), JSON.stringify({
            applied: new Date().toISOString(),
            plan: plan.id,
            commit: plan.commit,
            scope: plan.scope,
            uploaded: plan.uploads.length,
            deleted: plan.deletes.map(item => item.key),
            invalidations: plan.invalidations,
        }) + '\n')
        rmSync(plan_path(plan.id), {force: true})
    })
}


// Contents of the plan's generated uploads, made again from the plan's commit
async function regenerate(remote:Remote, plan:PublishPlan):Promise<Map<string, string>>{
    const generated = new Map<string, string>()
    if (plan.uploads.some(upload => upload.key === MANIFEST_KEY
            || upload.key === LEGACY_MANIFEST_KEY)){
        const blob = list_tree(DIST_REPO, plan.commit).get(MANIFEST_KEY)!
        const minified = JSON.stringify(JSON.parse(
            read_blobs(DIST_REPO, [blob]).get(blob)!.toString('utf8')))
        generated.set(MANIFEST_KEY, minified)
        generated.set(LEGACY_MANIFEST_KEY, minified.replace('"bibles":{', '"translations":{'))
    }
    generated.set(INDEX_KEY, remote.dynamic_index())
    return generated
}


// Upload contents after confirming they are exactly what was planned
async function put_verified(remote:Remote, upload:PlanUpload, body:Buffer|string):Promise<void>{
    if (md5(body) !== upload.md5){
        throw new Error(`Contents of ${upload.key} differ from the plan, so create a new plan`)
    }
    await remote.put(upload.key, body, type_from_path(upload.key))
}
