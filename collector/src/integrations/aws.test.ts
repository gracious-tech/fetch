
import {describe, it, vi} from 'vitest'
import {DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command, NoSuchKey}
    from '@aws-sdk/client-s3'

import {RemoteAWS} from './aws.js'
import {use_temp_cwd, write_files} from '../parts/test_utils.js'

import type {S3, ListObjectsV2CommandInput, ListObjectsV2CommandOutput}
    from '@aws-sdk/client-s3'
import type {CloudFront} from '@aws-sdk/client-cloudfront'


// Max objects per fake listing page (small so pagination is exercised)
const PAGE_SIZE = 2


// List fake objects like S3 does (sorted, paginated, grouping by delimiter)
function list_objects(objects:Record<string, string>, input:ListObjectsV2CommandInput):
        Partial<ListObjectsV2CommandOutput>{
    const prefix = input.Prefix ?? ''
    const entries:({key:string}|{dir:string})[] = []
    for (const key of Object.keys(objects).sort().filter(key => key.startsWith(prefix))){
        const slash = input.Delimiter ? key.indexOf('/', prefix.length) : -1
        if (slash === -1){
            entries.push({key})
        } else if (!entries.some(e => 'dir' in e && e.dir === key.slice(0, slash + 1))){
            entries.push({dir: key.slice(0, slash + 1)})
        }
    }
    const start = parseInt(input.ContinuationToken ?? '0')
    const page = entries.slice(start, start + PAGE_SIZE)
    return {
        Contents: page.flatMap(e => 'key' in e ? [{Key: e.key, ETag: objects[e.key] ?? ''}] : []),
        CommonPrefixes: page.flatMap(e => 'dir' in e ? [{Prefix: e.dir}] : []),
        ...(start + PAGE_SIZE < entries.length
            && {NextContinuationToken: String(start + PAGE_SIZE)}),
    }
}


// A remote whose S3/CloudFront clients are fakes serving the given objects (key -> ETag)
function make_remote(objects:Record<string, string> = {}){
    write_files({'config.yaml':
        'integrations:\n  aws:\n    bucket: bkt\n    region: reg\n    cloudfront: cfid\n'})
    const remote = new RemoteAWS()
    const send = vi.fn((command:unknown) => {
        if (command instanceof ListObjectsV2Command){
            return Promise.resolve(list_objects(objects, command.input))
        }
        return Promise.resolve({})
    })
    const putObject = vi.fn()
    const createInvalidation = vi.fn()
    remote._s3 = {send, putObject} as unknown as S3
    remote._cf = {createInvalidation} as unknown as CloudFront
    return {remote, send, putObject, createInvalidation}
}


describe('RemoteAWS', () => {

    use_temp_cwd()

    const md5 = 'a'.repeat(32)

    it("Loads config and generates an index for the bucket", ({expect}) => {
        const {remote} = make_remote()
        expect(remote._bucket).toBe('bkt')
        expect(remote._region).toBe('reg')
        expect(remote._cf_id).toBe('cfid')
        expect(remote.dynamic_index()).toContain('bkt')
    })

    it("Rejects an invalid config", ({expect}) => {
        write_files({'config.yaml': 'integrations:\n  aws:\n    bucket:\n'})
        expect(() => new RemoteAWS()).toThrow('Invalid data from config.yaml')
    })

    it("Lists keys with MD5s, fanning out per subdir", async ({expect}) => {
        const {remote, send} = make_remote({
            'manifest.json': `"${md5}"`,
            'bibles/a/1.json': `"${md5}"`,
            'bibles/a/2.json': `"${md5}"`,
            'bibles/a/3.json': '"abc-2"',  // Multipart upload, so MD5 unknown
            'bibles/b/1.json': `"${md5}"`,
            'bibles/manifest.json': `"${md5}"`,
            'notes/x/1.json': `"${md5}"`,
        })
        expect(await remote.list('bibles/')).toEqual(new Map([
            ['bibles/manifest.json', md5],
            ['bibles/a/1.json', md5],
            ['bibles/a/2.json', md5],
            ['bibles/a/3.json', ''],
            ['bibles/b/1.json', md5],
        ]))
        expect((await remote.list('')).size).toBe(7)
        expect(await remote.list('manifest.json')).toEqual(new Map([['manifest.json', md5]]))
        expect(await remote.list('bibles/a/3')).toEqual(new Map([['bibles/a/3.json', '']]))
        const delimited = send.mock.calls.map(c => c[0])
            .filter(c => c instanceof ListObjectsV2Command && c.input.Delimiter)
        expect(delimited.length).toBeGreaterThan(0)
    })

    it("Lists subdir names", async ({expect}) => {
        const {remote} = make_remote({'bibles/a/1': '', 'bibles/b/1': '', 'bibles/c/1': '',
            'bibles/manifest.json': ''})
        expect(await remote.list_dirs('bibles')).toEqual(['a', 'b', 'c'])
        expect(await remote.list_dirs('notes')).toEqual([])
    })

    it("Gets contents, or null when missing", async ({expect}) => {
        const {remote, send} = make_remote()
        send.mockImplementationOnce(() => Promise.resolve(
            {Body: {transformToString: () => Promise.resolve('{}')}}))
        expect(await remote.get('manifest.json')).toBe('{}')
        send.mockImplementationOnce(() => Promise.resolve({}))
        expect(await remote.get('manifest.json')).toBe('')
        send.mockImplementationOnce(() => Promise.reject(
            new NoSuchKey({message: "missing", $metadata: {}})))
        expect(await remote.get('manifest.json')).toBeNull()
        send.mockImplementationOnce(() => Promise.reject(new Error("denied")))
        await expect(remote.get('manifest.json')).rejects.toThrow("denied")
        const gets = send.mock.calls.map(c => c[0])
            .filter(c => c instanceof GetObjectCommand)
        expect(gets[0]?.input).toEqual({Bucket: 'bkt', Key: 'manifest.json'})
    })

    it("Uploads with a content type", async ({expect}) => {
        const {remote, putObject} = make_remote()
        await remote.put('bibles/x.json', 'body', 'application/json')
        expect(putObject).toHaveBeenCalledWith({Bucket: 'bkt', Key: 'bibles/x.json',
            Body: 'body', ContentType: 'application/json'})
    })

    it("Deletes in batches of 1000, failing on any errors", async ({expect}) => {
        const {remote, send} = make_remote()
        await remote.delete(Array.from({length: 1001}, (_, i) => `k${i}`))
        const deletes = send.mock.calls.map(c => c[0])
            .filter(c => c instanceof DeleteObjectsCommand)
            .map(c => c.input.Delete?.Objects?.length)
        expect(deletes).toEqual([1000, 1])

        send.mockImplementationOnce(() => Promise.resolve(
            {Errors: [{Key: 'k0', Message: "denied"}, {}]}))
        await expect(remote.delete(['k0'])).rejects.toThrow("Failed to delete 2 file(s), e.g. k0")
        send.mockImplementationOnce(() => Promise.resolve({Errors: [{}]}))
        await expect(remote.delete(['k0'])).rejects.toThrow("e.g. ?: ")
    })

    it("Invalidates the given paths", async ({expect}) => {
        const {remote, createInvalidation} = make_remote()
        await remote.invalidate(['/a', '/b/*'])
        expect(createInvalidation).toHaveBeenCalledWith({DistributionId: 'cfid',
            InvalidationBatch: {CallerReference: expect.any(String) as string,
                Paths: {Quantity: 2, Items: ['/a', '/b/*']}}})
    })
})
