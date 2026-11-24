
import {readFileSync} from 'node:fs'

import {describe, it, vi} from 'vitest'

import {sections_process} from './sections.js'
import {read_unpublished} from '../parts/unpublished.js'
import {use_temp_cwd, write_files} from '../parts/test_utils.js'


// Read the committed section data relative to CWD rather than the package dir
vi.mock('../parts/utils.js', async original => ({
    ...await original<typeof import('../parts/utils.js')>(),
    PKG_PATH: '.',
}))


describe('sections_process', () => {

    use_temp_cwd()

    it("Publishes section stats without their reasons", ({expect}) => {
        const stat = {start_chapter: 1, start_verse: 1, end_chapter: 1, end_verse: 5,
            importance: 5, popularity: 4}
        write_files({'dist/data/sections.json': {model: 'm', generated: '2026-01-01',
            sections: {jhn: [{...stat, reason: "Why"}], gen: [stat]}}})
        vi.spyOn(console, 'info').mockImplementation(() => undefined)

        sections_process()

        expect(JSON.parse(readFileSync('dist/sections/sections.json', 'utf-8'))).toEqual(
            {model: 'm', generated: '2026-01-01', sections: {jhn: [stat], gen: [stat]}})
        expect(console.info).toHaveBeenCalledWith("Wrote section data for 2 books")
        expect(JSON.parse(readFileSync('dist/sections/headings/index.json', 'utf-8')))
            .toEqual({})
        expect(read_unpublished()).toEqual(['sections'])
    })

    it("Publishes each language's headings without their English, plus an index", ({expect}) => {
        write_files({
            'dist/data/sections.json': {model: 'm', generated: '2026-01-01',
                sections: {gen: [{...range, importance: 1, popularity: 1}]}},
            'dist/data/section_headings/vie.json': headings({language: 'vie'}),
            'dist/data/section_headings/cmn_hans.json': headings({language: 'cmn',
                script: 'Hans'}),
        })
        vi.spyOn(console, 'info').mockImplementation(() => undefined)

        sections_process()

        const read = (id:string) =>
            JSON.parse(readFileSync(`dist/sections/headings/${id}.json`, 'utf-8')) as unknown
        expect(read('vie')).toEqual({language: 'vie', sections: {gen: [{...range, heading: 'H'}]}})
        expect(read('cmn_hans')).toEqual({language: 'cmn', script: 'Hans',
            sections: {gen: [{...range, heading: 'H'}]}})
        expect(read('index')).toEqual({cmn_hans: {language: 'cmn', script: 'Hans'},
            vie: {language: 'vie'}})
        expect(console.info).toHaveBeenCalledWith("Wrote section headings for 2 languages")
    })

    it("Refuses headings that don't match the shared sections", ({expect}) => {
        const stats = {model: 'm', generated: '2026-01-01',
            sections: {gen: [{...range, importance: 1, popularity: 1}]}}
        vi.spyOn(console, 'info').mockImplementation(() => undefined)

        // Different verse range
        write_files({'dist/data/sections.json': stats, 'dist/data/section_headings/vie.json':
            headings({language: 'vie'}, {...range, end_verse: 6})})
        expect(() => sections_process()).toThrow(
            `Section headings "vie" don't match the sections of gen`)

        // Missing a book
        write_files({'dist/data/sections.json': {...stats, sections: {...stats.sections,
            exo: stats.sections.gen}}, 'dist/data/section_headings/vie.json':
            headings({language: 'vie'})})
        expect(() => sections_process()).toThrow(
            `Section headings "vie" don't match the sections of exo`)

        // Book not in the shared sections
        write_files({'dist/data/sections.json': stats, 'dist/data/section_headings/vie.json': {
            ...headings({language: 'vie'}), sections: {gen: [heading(range)],
                exo: [heading(range)]}}})
        expect(() => sections_process()).toThrow(
            `Section headings "vie" have unknown books: exo`)
    })
})


// A one-section verse range, and source headings files covering it
const range = {start_chapter: 1, start_verse: 1, end_chapter: 1, end_verse: 5}
const heading = (r:typeof range) => ({...r, heading: 'H', english: 'E'})
const headings = (lang:{language:string, script?:string}, r=range) => ({...lang,
    reference: null, model: null, generated: '2026-01-01', sections: {gen: [heading(r)]}})

