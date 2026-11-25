
import {describe, it, vi, beforeEach} from 'vitest'

import {publish_apply, publish_plan} from './publish.js'
import {apply_plan, create_plan, load_plan, save_plan} from '../parts/publish_plan.js'

import type {PublishPlan} from '../parts/publish_plan.js'


// Mock the plan logic and AWS remote (tested separately)
vi.mock('../integrations/aws.js', () => ({RemoteAWS: class {}}))
vi.mock('../parts/publish_plan.js', () => ({create_plan: vi.fn(), save_plan: vi.fn(),
    load_plan: vi.fn(), apply_plan: vi.fn()}))


// A plan with the given parts
function plan(parts:Partial<PublishPlan>):PublishPlan{
    return {id: 'p1', created: '', commit: 'abcdef0123456789', scope: ['bibles/a'],
        prefixes: [], uploads: [], deletes: [], unchanged: 0, invalidations: [], warnings: [],
        ...parts}
}


describe('publish', () => {

    let output:string[] = []
    beforeEach(() => {
        output = []
        vi.spyOn(console, 'info').mockImplementation(msg => {
            output.push(String(msg))
        })
        vi.mocked(save_plan).mockReturnValue('.publish/plans/p1.json')
    })

    it("Summarises and saves a plan", async ({expect}) => {
        const uploads = Array.from({length: 21}, (_, i) => ({key: `bibles/a/${i}`, blob: 'b',
            md5: 'm', size: 100_000, server_md5: i ? 'old' : null}))
        vi.mocked(create_plan).mockResolvedValue({errors: [], plan: plan({uploads,
            deletes: [{key: 'bibles/a/x', server_md5: 'm'}], unchanged: 3,
            invalidations: ['/bibles/a/*'], warnings: ["careful"]})})
        await publish_plan({patterns: ['bibles/a']})
        expect(output[0]!.split('\n')).toEqual([
            "Plan for dist commit abcdef0123 (scope: bibles/a)",
            "Upload: 21 file(s), 1 new (2.0 MB)",
            "  + bibles/a/0",
            ...Array.from({length: 19}, (_, i) => `  ~ bibles/a/${i + 1}`),
            "  … and 1 more",
            "Delete: 1 file(s)",
            "  - bibles/a/x",
            "Unchanged: 3 file(s)",
            "Invalidate: /bibles/a/*",
            "WARNING: careful",
        ])
        expect(output[1]).toBe("Saved .publish/plans/p1.json\nApply with: publish apply p1"
            + " --allow-delete (once deletions are approved)")
    })

    it("Doesn't save plans with errors or nothing to do", async ({expect}) => {
        vi.mocked(create_plan).mockResolvedValue({errors: ["bad"], plan: plan({})})
        await expect(publish_plan({patterns: []})).rejects.toThrow("Plan not saved due to:\n  bad")

        vi.mocked(create_plan).mockResolvedValue({errors: [], plan: plan({unchanged: 2})})
        await publish_plan({patterns: []})
        expect(output[1]).toContain("Upload: 0 file(s), 0 new (0.0 KB)")
        expect(output[2]).toBe("Server already matches, so nothing to publish")
        expect(save_plan).not.toHaveBeenCalled()

        vi.mocked(create_plan).mockResolvedValue({errors: [], plan: plan({uploads: [
            {key: 'k', blob: null, md5: 'm', size: 1, server_md5: 'o'}]})})
        await publish_plan({patterns: []})
        expect(output.at(-1)).toBe("Saved .publish/plans/p1.json\nApply with: publish apply p1")
    })

    it("Applies a saved plan", async ({expect}) => {
        vi.mocked(load_plan).mockReturnValue(plan({}))
        await publish_apply('p1', true)
        expect(load_plan).toHaveBeenCalledWith('p1')
        expect(apply_plan).toHaveBeenCalledWith(expect.anything(), plan({}), true)
        expect(output).toEqual(["Published 0 upload(s) and 0 deletion(s) from dist commit"
            + " abcdef0123"])
    })
})
