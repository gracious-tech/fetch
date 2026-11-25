
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {existsSync, readFileSync, rmSync, writeFileSync} from 'node:fs'

import {describe, it, vi, beforeEach} from 'vitest'

import {apply_plan, create_plan, invalidation_paths, list_prefixes, load_plan, plan_path,
    save_plan, scope_matcher, PUBLISH_DIR} from './publish_plan.js'
import {use_temp_cwd, write_files} from './test_utils.js'

import type {PlanScope, Remote} from './publish_plan.js'


// MD5 hex digest
function md5(contents:Buffer|string):string{
    return createHash('md5').update(contents).digest('hex')
}


// A remote held in memory, recording what was done to it in order
class FakeRemote implements Remote {

    objects = new Map<string, string>()
    log:string[] = []

    async list(prefix:string){
        return new Map([...this.objects].filter(([key]) => key.startsWith(prefix))
            .map(([key, body]) => [key, md5(body)]))
    }
    async list_dirs(dir:string){
        return [...new Set([...this.objects.keys()].filter(key => key.startsWith(`${dir}/`))
            .map(key => key.split('/')).filter(parts => parts.length > 2).map(parts => parts[1]!))]
    }
    async get(key:string){
        return this.objects.get(key) ?? null
    }
    async put(key:string, body:Buffer|string, type:string){
        this.objects.set(key, body.toString())
        this.log.push(`put ${key} ${type}`)
    }
    async delete(keys:string[]){
        for (const key of keys){
            this.objects.delete(key)
        }
        this.log.push(`delete ${keys.join(',')}`)
    }
    async invalidate(paths:string[]){
        this.log.push(`invalidate ${paths.join(',')}`)
    }
    dynamic_index(){
        return '<html>'
    }
}


// A manifest JSON listing the given bibles
function manifest(...bibles:string[]):string{
    return JSON.stringify({bibles: Object.fromEntries(bibles.map(id => [id, {}])), glosses: {},
        notes: {}}, null, 4)
}


// Write (or delete when null) files in dist and commit them, returning the commit hash
function commit(files:Record<string, string|null>):string{
    for (const [path, contents] of Object.entries(files)){
        if (contents === null){
            rmSync(`dist/${path}`)
        } else {
            write_files({[`dist/${path}`]: contents})
        }
    }
    const git = (...args:string[]) => execFileSync('git', ['-C', 'dist', '-c', 'user.name=t',
        '-c', 'user.email=t@t', ...args], {encoding: 'utf8'}).trim()
    git('add', '-A')
    git('commit', '-q', '-m', 'test')
    return git('rev-parse', 'HEAD')
}


// Create a plan, failing the test if it has errors
async function plan_for(remote:Remote, scope:Partial<PlanScope>){
    const {plan, errors} = await create_plan(remote, {patterns: [], ...scope})
    if (errors.length){
        throw new Error(errors.join('\n'))
    }
    return plan
}


describe('scope helpers', () => {

    it("Matches paths, dirs and globs", ({expect}) => {
        const in_scope = scope_matcher(['bibles/a', 'notes/*/x.json', 'manifest.json'])
        expect(in_scope('bibles/a')).toBe(true)
        expect(in_scope('bibles/a/gen.json')).toBe(true)
        expect(in_scope('bibles/ab/gen.json')).toBe(false)
        expect(in_scope('notes/n/x.json')).toBe(true)
        expect(in_scope('notes/n/y.json')).toBe(false)
        expect(in_scope('manifest.json')).toBe(true)
        expect(scope_matcher([''])('anything')).toBe(true)
    })

    it("Matches globs without crossing dirs except for **", ({expect}) => {
        const matches = (glob:string, key:string) => scope_matcher([glob])(key)
        expect(matches('bibles/*/extra.json', 'bibles/a/extra.json')).toBe(true)
        expect(matches('bibles/*/extra.json', 'bibles/a/b/extra.json')).toBe(false)
        expect(matches('bibles/**/gen.json', 'bibles/a/txt/gen.json')).toBe(true)
        expect(matches('bibles/**/gen.json', 'bibles/gen.json')).toBe(true)
        expect(matches('bibles/**', 'bibles/a/txt/gen.json')).toBe(true)
        expect(matches('bibles/a/???.json', 'bibles/a/gen.json')).toBe(true)
        expect(matches('bibles/a/???.json', 'bibles/a/gen1.json')).toBe(false)
        // Other characters are literal
        expect(matches('*.json', 'manifestXjson')).toBe(false)
        expect(matches('a+(b)/*', 'a+(b)/c')).toBe(true)
    })

    it("Lists by prefixes at most one resource deep", ({expect}) => {
        expect(list_prefixes(['bibles/a/txt/gen.json', 'bibles/a/extra.json', 'manifest.json']))
            .toEqual(['bibles/a/', 'manifest.json'])
        expect(list_prefixes(['bibles/*/extra.json', 'bibles/a', 'bibles/b/x.json']))
            .toEqual(['bibles/'])
        expect(list_prefixes(['*.json', 'bibles/a'])).toEqual([''])
    })

    it("Invalidates the fewest paths covering all changes", ({expect}) => {
        expect(invalidation_paths([])).toEqual([])
        expect(invalidation_paths(['manifest.json', 'bibles/a/x']))
            .toEqual(['/manifest.json', '/bibles/a/x'])
        const many = Array.from({length: 20}, (_, i) => `bibles/${i % 2 ? 'a' : 'b'}/${i}`)
        expect(invalidation_paths([...many, 'manifest.json']))
            .toEqual(['/bibles/a/*', '/bibles/b/*', '/manifest.json'])
        const resources = Array.from({length: 20}, (_, i) => `bibles/${i}/x`)
        expect(invalidation_paths([...resources, 'notes/n/x'])).toEqual(['/bibles/*', '/notes/*'])
        const categories = Array.from({length: 20}, (_, i) => `c${i}/r/x`)
        expect(invalidation_paths(categories)).toEqual(['/*'])
    })
})


describe('publishing', () => {

    use_temp_cwd()
    let remote:FakeRemote
    beforeEach(() => {
        vi.spyOn(console, 'info').mockImplementation(() => undefined)
        execFileSync('git', ['init', '-q', 'dist'])
        remote = new FakeRemote()
    })

    it("Plans only what differs within the scope, from committed content", async ({expect}) => {
        const head = commit({'manifest.json': manifest('a', 'b'), 'bibles/a/gen.json': "new",
            'bibles/a/exo.json': "same", 'bibles/b/gen.json': "b", '.gitignore': "x"})
        remote.objects = new Map([['manifest.json', manifest('a', 'b')],
            ['bibles/a/gen.json', "old"], ['bibles/a/exo.json', "same"],
            ['bibles/a/stale.json', "x"], ['bibles/b/gen.json', "old b"]])
        // Uncommitted changes are ignored (another session may be mid-way through them)
        write_files({'dist/bibles/a/gen.json': "half written", 'dist/bibles/a/lev.json': "?"})

        const plan = await plan_for(remote, {patterns: ['./bibles/a/']})
        expect(plan.commit).toBe(head)
        expect(plan.prefixes).toEqual(['bibles/a'])
        expect(plan.uploads).toEqual([{key: 'bibles/a/gen.json', blob: expect.any(String) as string,
            md5: md5("new"), size: 3, server_md5: md5("old")}])
        expect(plan.deletes).toEqual([{key: 'bibles/a/stale.json', server_md5: md5("x")}])
        expect(plan.unchanged).toBe(1)
        expect(plan.invalidations).toEqual(['/bibles/a/gen.json', '/bibles/a/stale.json'])
        expect(plan.warnings).toEqual(["2 uncommitted file(s) in scope won't be published"
            + " (e.g. bibles/a/gen.json, bibles/a/lev.json)"])

        // MD5s are cached by blob, and a corrupt cache is rebuilt
        expect(existsSync(`${PUBLISH_DIR}/md5_cache.json`)).toBe(true)
        expect((await plan_for(remote, {patterns: ['bibles/a']})).uploads).toHaveLength(1)
        writeFileSync(`${PUBLISH_DIR}/md5_cache.json`, 'corrupt')
        expect((await plan_for(remote, {patterns: ['bibles/a']})).uploads).toHaveLength(1)

        // Applying publishes the committed content and records it
        expect(existsSync(save_plan(plan))).toBe(true)
        await expect(apply_plan(remote, load_plan(plan.id), false)).rejects.toThrow(
            "Plan deletes 1 file(s) from the server, so needs --allow-delete")
        await apply_plan(remote, load_plan(plan_path(plan.id)), true)
        expect(remote.objects.get('bibles/a/gen.json')).toBe("new")
        expect(remote.objects.has('bibles/a/stale.json')).toBe(false)
        expect(remote.objects.get('bibles/b/gen.json')).toBe("old b")
        expect(remote.log).toEqual(['put bibles/a/gen.json application/json',
            'delete bibles/a/stale.json', 'invalidate /bibles/a/gen.json,/bibles/a/stale.json'])
        expect(existsSync(plan_path(plan.id))).toBe(false)
        expect(existsSync(`${PUBLISH_DIR}/lock`)).toBe(false)
        const log = JSON.parse(readFileSync(`${PUBLISH_DIR}/log.jsonl`, 'utf8')) as
            Record<string, unknown>
        expect(log).toMatchObject({plan: plan.id, commit: head, scope: ['./bibles/a/'],
            uploaded: 1, deleted: ['bibles/a/stale.json']})
    })

    it("Publishes everything, generating the manifests and index last", async ({expect}) => {
        commit({'manifest.json': manifest('a'), 'bibles/a/gen.json': "gen"})
        remote.objects.set('_old.html', "x")
        const plan = await plan_for(remote, {all: true})
        expect(plan.scope).toEqual(['--all'])
        expect(plan.prefixes).toEqual([''])
        expect(plan.uploads.map(upload => upload.key)).toEqual(['_dynamic_index.html',
            'bibles/a/gen.json', 'bibles/manifest.json', 'manifest.json'])
        expect(plan.uploads.find(u => u.key === 'manifest.json')!.size).toBe(
            JSON.stringify(JSON.parse(manifest('a'))).length)
        await apply_plan(remote, plan, true)
        expect(remote.log).toEqual([
            'put bibles/a/gen.json application/json',
            'put _dynamic_index.html text/html',
            'put bibles/manifest.json application/json',
            'put manifest.json application/json',
            'delete _old.html',
            'invalidate /_dynamic_index.html,/bibles/a/gen.json,/bibles/manifest.json,'
                + '/manifest.json,/_old.html',
        ])
        expect(remote.objects.get('manifest.json'))
            .toBe('{"bibles":{"a":{}},"glosses":{},"notes":{}}')
        expect(remote.objects.get('bibles/manifest.json')).toContain('"translations":{"a"')

        // Nothing left to do, and generated files are never deleted even when not generated
        expect((await plan_for(remote, {all: true})).uploads).toEqual([])
        const bibles = await plan_for(remote, {patterns: ['bibles']})
        expect(bibles.uploads).toEqual([])
        expect(bibles.deletes).toEqual([])
    })

    it("Scopes to files changed since a commit", async ({expect}) => {
        const base = commit({'manifest.json': manifest('a'), 'bibles/a/gen.json': "1",
            'bibles/a/exo.json': "1"})
        remote.objects = new Map([['manifest.json', JSON.stringify(JSON.parse(manifest('a')))],
            ['bibles/a/gen.json', "1"], ['bibles/a/exo.json', "1"], ['bibles/a/lev.json', "1"]])
        commit({'bibles/a/gen.json': "2", 'bibles/a/exo.json': null})
        const plan = await plan_for(remote, {since: base})
        expect(plan.scope).toEqual([`--since ${base}`])
        expect(plan.uploads.map(u => u.key)).toEqual(['bibles/a/gen.json'])
        // Only the file deleted in git is deleted (not other stale files in the same dir)
        expect(plan.deletes.map(d => d.key)).toEqual(['bibles/a/exo.json'])

        await expect(create_plan(remote, {patterns: []})).rejects.toThrow("Nothing in scope")
    })

    it("Refuses plans that would leave the manifest and server disagreeing", async ({expect}) => {
        commit({'manifest.json': manifest('a', 'gone'), 'bibles/new/gen.json': "1",
            'bibles/a/gen.json': "1"})
        remote.objects = new Map([['manifest.json', manifest('a', 'gone')],
            ['bibles/gone/gen.json', "1"], ['bibles/orphan/gen.json', "1"]])
        const {errors, plan} = await create_plan(remote,
            {patterns: ['bibles/new', 'bibles/gone']})
        expect(errors.sort()).toEqual([
            "Manifest lists bibles/a but it wouldn't be on the server",
            "Manifest lists bibles/gone but it wouldn't be on the server",
            "Uploading bibles/new but the manifest doesn't list it",
        ])
        expect(plan.warnings).toContain("bibles/orphan is on the server but not in the manifest"
            + " (include it in the scope to delete it)")

        // Removing a resource from the manifest and server together is fine
        commit({'manifest.json': manifest('a'), 'bibles/new/gen.json': null})
        remote.objects.set('bibles/a/gen.json', "1")
        const removal = await plan_for(remote,
            {patterns: ['bibles/gone', 'bibles/orphan', 'manifest.json']})
        expect(removal.deletes.map(d => d.key))
            .toEqual(['bibles/gone/gen.json', 'bibles/orphan/gen.json'])

        // A partially deleted resource is still on the server
        remote.objects.set('bibles/a/extra.json', "1")
        const partial = await plan_for(remote, {patterns: ['bibles/a/extra.json']})
        expect(partial.deletes.map(d => d.key)).toEqual(['bibles/a/extra.json'])
    })

    it("Needs a committed manifest only to publish it", async ({expect}) => {
        commit({'bibles/a/gen.json': "1"})
        expect((await plan_for(remote, {patterns: ['bibles/a']})).uploads).toHaveLength(1)
        const {errors} = await create_plan(remote, {patterns: ['manifest.json']})
        expect(errors).toEqual(["manifest.json is in scope but isn't committed"])
    })

    it("Aborts applying when dist or the server changed since planning", async ({expect}) => {
        commit({'bibles/a/gen.json': "1", 'bibles/a/exo.json': "1"})
        const plan = await plan_for(remote, {patterns: ['bibles/a']})

        commit({'bibles/a/gen.json': "2"})
        await expect(apply_plan(remote, plan, false)).rejects.toThrow(
            "1 planned file(s) changed in dist since the plan (e.g. bibles/a/gen.json)")

        commit({'bibles/a/gen.json': "1"})
        remote.objects.set('bibles/a/exo.json', "other session")
        await expect(apply_plan(remote, plan, false)).rejects.toThrow(
            "1 planned file(s) changed on the server since the plan (e.g. bibles/a/exo.json)")
        remote.objects.clear()

        // Contents must still match what was planned
        const tampered = {...plan, uploads: plan.uploads.map(u => ({...u, md5: 'x'}))}
        await expect(apply_plan(remote, tampered, false)).rejects.toThrow(
            "Contents of bibles/a/exo.json differ from the plan")
        expect(existsSync(`${PUBLISH_DIR}/lock`)).toBe(false)
    })

    it("Applies only one plan at a time", async ({expect}) => {
        commit({'bibles/a/gen.json': "1"})
        const plan = await plan_for(remote, {patterns: ['bibles/a']})
        write_files({[`${PUBLISH_DIR}/lock`]: String(process.pid)})
        await expect(apply_plan(remote, plan, false)).rejects.toThrow(
            `Another publish (pid ${process.pid}) is in progress`)

        // A process of another user still holds it
        const kill = vi.spyOn(process, 'kill').mockImplementationOnce(() => {
            throw Object.assign(new Error("EPERM"), {code: 'EPERM'})
        })
        await expect(apply_plan(remote, plan, false)).rejects.toThrow("Another publish")
        kill.mockRestore()

        // A lock left by a dead process is taken over
        write_files({[`${PUBLISH_DIR}/lock`]: '999999999'})
        await apply_plan(remote, plan, false)
        expect(remote.objects.get('bibles/a/gen.json')).toBe("1")
        expect(existsSync(`${PUBLISH_DIR}/lock`)).toBe(false)
    })
})
