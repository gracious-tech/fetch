
import {RemoteAWS} from '../integrations/aws.js'
import {apply_plan, create_plan, load_plan, save_plan} from '../parts/publish_plan.js'

import type {PlanScope} from '../parts/publish_plan.js'


// Max files listed per section of a plan's summary (the saved plan has them all)
const MAX_LISTED = 20


// Human readable size
function format_size(bytes:number):string{
    if (bytes < 1024 * 1024){
        return `${(bytes / 1024).toFixed(1)} KB`
    }
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}


// Up to MAX_LISTED of the given lines, noting how many were left out
function listed(lines:string[]):string[]{
    const shown = lines.slice(0, MAX_LISTED)
    if (lines.length > shown.length){
        shown.push(`  … and ${lines.length - shown.length} more`)
    }
    return shown
}


// Plan publishing a scope of dist's committed content, saving the plan if it is valid
export async function publish_plan(scope:PlanScope):Promise<void>{
    const {plan, errors} = await create_plan(new RemoteAWS(), scope)
    const added = plan.uploads.filter(upload => upload.server_md5 === null)
    const bytes = plan.uploads.reduce((sum, upload) => sum + upload.size, 0)
    console.info([
        `Plan for dist commit ${plan.commit.slice(0, 10)} (scope: ${plan.scope.join(' ')})`,
        `Upload: ${plan.uploads.length} file(s), ${added.length} new (${format_size(bytes)})`,
        ...listed(plan.uploads.map(u => `  ${u.server_md5 === null ? '+' : '~'} ${u.key}`)),
        `Delete: ${plan.deletes.length} file(s)`,
        ...listed(plan.deletes.map(item => `  - ${item.key}`)),
        `Unchanged: ${plan.unchanged} file(s)`,
        `Invalidate: ${plan.invalidations.join(' ') || 'nothing'}`,
        ...plan.warnings.map(warning => `WARNING: ${warning}`),
    ].join('\n'))
    if (errors.length){
        throw new Error(`Plan not saved due to:\n${errors.map(e => `  ${e}`).join('\n')}`)
    }
    if (!plan.uploads.length && !plan.deletes.length){
        console.info("Server already matches, so nothing to publish")
        return
    }
    const path = save_plan(plan)
    console.info(`Saved ${path}\nApply with: publish apply ${plan.id}`
        + (plan.deletes.length ? ' --allow-delete (once deletions are approved)' : ''))
}


// Apply a saved plan
export async function publish_apply(id:string, allow_delete:boolean):Promise<void>{
    const plan = load_plan(id)
    await apply_plan(new RemoteAWS(), plan, allow_delete)
    console.info(`Published ${plan.uploads.length} upload(s) and ${plan.deletes.length}`
        + ` deletion(s) from dist commit ${plan.commit.slice(0, 10)}`)
}
