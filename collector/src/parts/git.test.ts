
import {execFileSync} from 'node:child_process'
import {rmSync} from 'node:fs'

import {describe, it} from 'vitest'

import {blob_sizes, changed_paths, ensure_repo_root, list_tree, read_blobs, resolve_commit,
    uncommitted_paths} from './git.js'
import {use_temp_cwd, write_files} from './test_utils.js'


// Run git in the test repo
function git(...args:string[]):string{
    return execFileSync('git', ['-C', 'repo', '-c', 'user.name=t', '-c', 'user.email=t@t',
        ...args], {encoding: 'utf8'}).trim()
}


// Write (or delete when null) files in the test repo and commit them, returning the commit
function commit(files:Record<string, string|null>):string{
    for (const [path, contents] of Object.entries(files)){
        if (contents === null){
            rmSync(`repo/${path}`)
        } else {
            write_files({[`repo/${path}`]: contents})
        }
    }
    git('add', '-A')
    git('commit', '-q', '-m', 'test')
    return git('rev-parse', 'HEAD')
}


describe('git', () => {

    use_temp_cwd()

    it("Reads trees, blobs and changes", ({expect}) => {
        execFileSync('git', ['init', '-q', 'repo'])
        const first = commit({'a.txt': "A", 'dir/b.json': "BB"})
        const second = commit({'a.txt': null, 'dir/b.json': "B2", 'dir/c d.txt': "C"})
        expect(resolve_commit('repo', 'HEAD')).toBe(second)
        expect(resolve_commit('repo', 'HEAD~1')).toBe(first)
        expect(() => resolve_commit('repo', 'nope')).toThrow()

        const tree = list_tree('repo', first)
        expect([...tree.keys()]).toEqual(['a.txt', 'dir/b.json'])
        const blobs = read_blobs('repo', [...tree.values()])
        expect([...blobs.values()].map(blob => blob.toString())).toEqual(["A", "BB"])
        expect([...blob_sizes('repo', [...tree.values()]).values()]).toEqual([1, 2])
        expect(read_blobs('repo', []).size).toBe(0)
        expect(blob_sizes('repo', []).size).toBe(0)
        expect(() => read_blobs('repo', ['0'.repeat(40)])).toThrow("Failed to read git blob")
        expect(() => blob_sizes('repo', ['0'.repeat(40)])).toThrow("Failed to read git blob")

        expect(changed_paths('repo', first, second)).toEqual(['a.txt', 'dir/b.json', 'dir/c d.txt'])

        expect(uncommitted_paths('repo')).toEqual([])
        write_files({'repo/dir/b.json': "dirty", 'repo/new/e.txt': "E"})
        expect(uncommitted_paths('repo').sort()).toEqual(['dir/b.json', 'new/e.txt'])
    })

    it("Requires a dir to be the root of its own repo with commits", ({expect}) => {
        expect(() => ensure_repo_root('repo')).toThrow(
            "'repo' must be a git repo, as only committed content is published.\n"
            + "To set it up, run:\n  git -C repo init\n  git -C repo add -A\n"
            + '  git -C repo commit -m "Initial"')
        execFileSync('git', ['init', '-q', 'repo'])
        expect(() => ensure_repo_root('repo')).toThrow("'repo' has no commits yet")
        write_files({'repo/sub/x': "x"})
        expect(() => ensure_repo_root('repo/sub')).toThrow(
            "'repo/sub' must be its own git repo, but is within another one")
        commit({'a': "a"})
        expect(() => ensure_repo_root('repo')).not.toThrow()

        // A missing git is explained
        const path = process.env['PATH']
        process.env['PATH'] = ''
        try {
            expect(() => ensure_repo_root('repo')).toThrow("git is required but wasn't found")
        } finally {
            process.env['PATH'] = path
        }
    })
})
