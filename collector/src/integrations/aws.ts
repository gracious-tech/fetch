
import {readFileSync} from 'node:fs'

import {parse as parse_yaml} from 'yaml'
import {S3, ListObjectsV2Command, DeleteObjectsCommand, GetObjectCommand, NoSuchKey}
    from '@aws-sdk/client-s3'
import {CloudFront} from '@aws-sdk/client-cloudfront'

import {generate_dir_index_content} from '../parts/indexes.js'
import {concurrent, validate} from '../parts/utils.js'
import {collection_config} from '../parts/schemas.js'

import type {Remote} from '../parts/publish_plan.js'


// The collection's S3 bucket (behind CloudFront) as a publishing remote
export class RemoteAWS implements Remote {

    _s3:S3
    _bucket:string
    _region:string
    _cf:CloudFront
    _cf_id:string

    constructor(){
        // Load config and init clients
        const raw_config:unknown = parse_yaml(readFileSync('config.yaml', 'utf-8'))
        const config = validate(raw_config, collection_config, 'config.yaml').integrations.aws
        this._s3 = new S3({region: config.region})
        this._bucket = config.bucket
        this._region = config.region
        this._cf = new CloudFront({region: config.region})
        this._cf_id = config.cloudfront
    }

    // Every key under the prefix with its MD5 (fanning out per subdir when given a dir)
    async list(prefix:string):Promise<Map<string, string>>{
        const objects = new Map<string, string>()
        if (prefix !== '' && !prefix.endsWith('/')){
            await this._list_pages(prefix, false, objects)
            return objects
        }
        const subdirs = await this._list_pages(prefix, true, objects)
        await concurrent(subdirs.map(subdir => async () => {
            await this._list_pages(subdir, false, objects)
        }), 16)
        return objects
    }

    // Add the objects under a prefix to the given map, returning any subdir prefixes
    async _list_pages(prefix:string, delimit:boolean, objects:Map<string, string>):
            Promise<string[]>{
        const subdirs:string[] = []
        let continuation_token:string|undefined
        do {
            const response = await this._s3.send(new ListObjectsV2Command({
                Bucket: this._bucket,
                Prefix: prefix,
                ...(delimit && {Delimiter: '/'}),
                ...(continuation_token && {ContinuationToken: continuation_token}),
            }))
            for (const obj of response.Contents ?? []){
                if (obj.Key){
                    // ETag is the quoted MD5 except for multipart uploads (which contain a dash)
                    const etag = (obj.ETag ?? '').replaceAll('"', '')
                    objects.set(obj.Key, /^[0-9a-f]{32}$/.test(etag) ? etag : '')
                }
            }
            subdirs.push(...(response.CommonPrefixes ?? [])
                .flatMap(common => common.Prefix ? [common.Prefix] : []))
            continuation_token = response.NextContinuationToken
        } while (continuation_token)
        return subdirs
    }

    // Names of the immediate subdirs of the given dir
    async list_dirs(dir:string):Promise<string[]>{
        const subdirs = await this._list_pages(`${dir}/`, true, new Map())
        return subdirs.map(subdir => subdir.slice(dir.length + 1, -1)).filter(id => id)
    }

    // Contents of a key, or null if it doesn't exist
    async get(key:string):Promise<string|null>{
        try {
            const response = await this._s3.send(new GetObjectCommand(
                {Bucket: this._bucket, Key: key}))
            return await response.Body?.transformToString('utf8') ?? ''
        } catch (error){
            if (error instanceof NoSuchKey){
                return null
            }
            throw error
        }
    }

    // Upload contents to a key
    async put(key:string, body:Buffer|string, type:string):Promise<void>{
        await this._s3.putObject({Bucket: this._bucket, Key: key, Body: body, ContentType: type})
    }

    // Delete the given keys
    async delete(keys:string[]):Promise<void>{
        // S3 allows up to 1000 keys per request, and reports failures rather than throwing
        for (let i = 0; i < keys.length; i += 1000){
            const response = await this._s3.send(new DeleteObjectsCommand({
                Bucket: this._bucket,
                Delete: {Objects: keys.slice(i, i + 1000).map(key => ({Key: key}))},
            }))
            if (response.Errors?.length){
                throw new Error(`Failed to delete ${response.Errors.length} file(s), e.g. `
                    + `${response.Errors[0]!.Key ?? '?'}: ${response.Errors[0]!.Message ?? ''}`)
            }
        }
    }

    // Clear the given paths from the CloudFront cache
    async invalidate(paths:string[]):Promise<void>{
        await this._cf.createInvalidation({DistributionId: this._cf_id, InvalidationBatch: {
            CallerReference: new Date().getTime().toString(),
            Paths: {Quantity: paths.length, Items: paths},
        }})
    }

    // HTML of the S3 API-powered dir listing served for paths that don't exist
    dynamic_index():string{
        return generate_dir_index_content(this._bucket, this._region)
    }
}
