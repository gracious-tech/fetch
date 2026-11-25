
import {execFileSync} from 'node:child_process'


// Run git in the given repo and return its raw stdout
function git(repo:string, args:string[], input?:string):Buffer{
    return execFileSync('git', ['-C', repo, ...args],
        {input, maxBuffer: 2 ** 30, stdio: ['pipe', 'pipe', 'pipe']})
}


// Split NUL-separated output into its non-empty entries
function split_nul(output:Buffer):string[]{
    return output.toString('utf8').split('\0').filter(entry => entry)
}


// Ensure a dir is the root of its own git repo with at least one commit, explaining how if not
// NOTE Uses git's path of the dir within its repo (rather than comparing paths, which differ in
//      separators, case and symlinks across platforms)
export function ensure_repo_root(repo:string):void{
    const setup = `To set it up, run:\n  git -C ${repo} init\n  git -C ${repo} add -A\n`
        + `  git -C ${repo} commit -m "Initial"`
    let prefix:string
    try {
        prefix = git(repo, ['rev-parse', '--show-prefix']).toString('utf8').trim()
    } catch (error){
        if ((error as NodeJS.ErrnoException).code === 'ENOENT'){
            throw new Error("git is required but wasn't found (install it and add it to PATH)")
        }
        throw new Error(`'${repo}' must be a git repo, as only committed content is published.\n`
            + setup)
    }
    if (prefix){
        throw new Error(`'${repo}' must be its own git repo, but is within another one.\n${setup}`)
    }
    try {
        resolve_commit(repo, 'HEAD')
    } catch {
        throw new Error(`'${repo}' has no commits yet, so commit its contents first`)
    }
}


// Full hash of the commit the given revision refers to
export function resolve_commit(repo:string, rev:string):string{
    return git(repo, ['rev-parse', '--verify', '--end-of-options', `${rev}^{commit}`])
        .toString('utf8').trim()
}


// Map of every file path in a commit to its blob hash
export function list_tree(repo:string, commit:string):Map<string, string>{
    const tree = new Map<string, string>()
    for (const entry of split_nul(git(repo, ['ls-tree', '-r', '-z', '--full-tree', commit]))){
        // Format: "<mode> <type> <hash>\t<path>"
        const [meta = '', path = ''] = entry.split('\t', 2)
        const [, type, hash] = meta.split(' ')
        if (type === 'blob' && hash){
            tree.set(path, hash)
        }
    }
    return tree
}


// Paths of files that differ between two commits (including additions and deletions)
export function changed_paths(repo:string, from:string, to:string):string[]{
    return split_nul(git(repo, ['diff', '--name-only', '-z', '--no-renames', from, to, '--']))
}


// Paths of files with uncommitted changes in the working tree (including untracked files)
export function uncommitted_paths(repo:string):string[]{
    // Format: "XY <path>" (renames are disabled so each entry is a single path)
    return split_nul(git(repo, ['status', '--porcelain', '-z', '--untracked-files=all',
        '--no-renames'])).map(entry => entry.slice(3))
}


// Sizes of the given blobs in bytes (without reading their contents)
export function blob_sizes(repo:string, hashes:string[]):Map<string, number>{
    const sizes = new Map<string, number>()
    if (!hashes.length){
        return sizes
    }
    // Output per blob is "<hash> blob <size>"
    const output = git(repo, ['cat-file', '--batch-check'], hashes.join('\n') + '\n')
    for (const line of output.toString('utf8').split('\n').filter(line => line)){
        const [hash = '', type, size] = line.split(' ')
        if (type !== 'blob' || size === undefined){
            throw new Error(`Failed to read git blob: ${hash}`)
        }
        sizes.set(hash, parseInt(size))
    }
    return sizes
}


// Contents of the given blobs, read in a single git process
export function read_blobs(repo:string, hashes:string[]):Map<string, Buffer>{
    const blobs = new Map<string, Buffer>()
    if (!hashes.length){
        return blobs
    }
    // Output per blob is "<hash> blob <size>\n<contents>\n"
    const output = git(repo, ['cat-file', '--batch'], hashes.join('\n') + '\n')
    let offset = 0
    while (offset < output.length){
        const header_end = output.indexOf(0x0a, offset)
        const [hash = '', type, size] = output.subarray(offset, header_end).toString('utf8')
            .split(' ')
        if (type !== 'blob' || size === undefined){
            throw new Error(`Failed to read git blob: ${hash}`)
        }
        const start = header_end + 1
        const end = start + parseInt(size)
        blobs.set(hash, output.subarray(start, end))
        offset = end + 1
    }
    return blobs
}
