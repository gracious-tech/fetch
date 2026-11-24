import {existsSync, readdirSync} from 'node:fs'
import {join} from 'node:path'

import {mkdir_exist, read_json, write_json, PKG_PATH} from '../parts/utils.js'
import {add_unpublished} from '../parts/unpublished.js'
import {dist_section_data, source_section_headings} from '../parts/schemas.js'

import type {DistSectionData, DistSectionHeadings, DistSectionHeadingsIndex}
    from '../parts/shared_types'


// Identify a section by its verse range (to compare breakdowns)
const range_key = (section:{start_chapter:number, start_verse:number, end_chapter:number,
    end_verse:number}) =>
    `${section.start_chapter}:${section.start_verse}-${section.end_chapter}:${section.end_verse}`


// Copy the committed section stats and per-language headings into the collection's dist dir
// NOTE Data is generated separately by `.bin/gen_section_data.ts` and
//      `.bin/gen_section_headings.ts` (paid model calls)
export function sections_process(){

    // Read the committed source of truth (bundled with the package)
    const data = read_json(join(PKG_PATH, 'dist', 'data', 'sections.json'), dist_section_data)

    // Strip each section's `reason` as it's only kept in the source for auditability
    const published:DistSectionData = {
        model: data.model,
        generated: data.generated,
        sections: Object.fromEntries(
            Object.entries(data.sections).map(([book, sections]) => [
                book,
                sections.map(({reason, ...stat}) => stat),
            ]),
        ),
    }

    const dir = join('dist', 'sections')
    mkdir_exist(dir)
    write_json(join(dir, 'sections.json'), published)
    console.info(`Wrote section data for ${Object.keys(published.sections).length} books`)

    // The stats define the shared breakdown, which every language's headings must match exactly
    const ranges = Object.fromEntries(Object.entries(data.sections).map(
        ([book, sections]) => [book, sections.map(range_key).join(',')]))
    publish_headings(ranges)

    add_unpublished(['sections'])
}


// Publish each language's headings (and an index of them), verifying they cover every section
function publish_headings(ranges:Record<string, string>){

    const source_dir = join(PKG_PATH, 'dist', 'data', 'section_headings')
    const ids = existsSync(source_dir) ? readdirSync(source_dir)
        .filter(name => name.endsWith('.json'))
        .map(name => name.slice(0, -'.json'.length))
        .sort() : []

    const out_dir = join('dist', 'sections', 'headings')
    mkdir_exist(out_dir)
    const index:DistSectionHeadingsIndex = {}
    for (const id of ids){
        const source = read_json(join(source_dir, `${id}.json`), source_section_headings)

        // Refuse partial or misaligned data rather than publish headings for the wrong verses
        for (const [book, book_ranges] of Object.entries(ranges)){
            const actual = (source.sections[book] ?? []).map(range_key).join(',')
            if (actual !== book_ranges){
                throw new Error(`Section headings "${id}" don't match the sections of ${book}`)
            }
        }
        const extra_books = Object.keys(source.sections).filter(book => !(book in ranges))
        if (extra_books.length){
            throw new Error(`Section headings "${id}" have unknown books: ${extra_books.join()}`)
        }

        const lang = {language: source.language,
            ...(source.script === undefined ? {} : {script: source.script})}
        const published:DistSectionHeadings = {
            ...lang,
            sections: Object.fromEntries(Object.entries(source.sections).map(
                ([book, sections]) => [book, sections.map(({english, ...section}) => section)])),
        }
        write_json(join(out_dir, `${id}.json`), published)
        index[id] = lang
    }
    write_json(join(out_dir, 'index.json'), index)
    console.info(`Wrote section headings for ${ids.length} languages`)
}
