
import {join} from 'node:path'
import {existsSync} from 'node:fs'

import {convert as html_to_text} from 'html-to-text'

import * as tyndale from '../integrations/tyndale.js'
import {clean_dir, list_dirs, mkdir_exist, write_json} from '../parts/utils.js'
import {update_manifest} from '../parts/manifest.js'
import {html_note_to_typst, default_notes_typst_definitions} from '../parts/notes_typst.js'
import {check_typst_snippets} from '../parts/typst_check.js'

import type {TypstSnippet} from '../parts/typst_check.js'

import type {NotesData} from '../parts/shared_types'


// At the moment only have support for Tyndale notes
export async function update_notes(redownload:boolean){
    if (!existsSync(tyndale.tyndale_source_dir) || redownload){
        await tyndale.download_notes()
    }
    await notes_process()

    // Update manifest whenever dist files change
    await update_manifest()
}


// Process available notes in sources dir and convert to publishable formats
export async function notes_process(){

    // Clean existing notes dir in dist
    // NOTE Would find a way to append instead if many notes available
    clean_dir(join('dist', 'notes'))

    // Loop through available notes
    // NOTE So far hardcoded to just check for tyndale notes
    for (const id of list_dirs(join('sources', 'notes', 'tyndale'))){
        // HTML is the source format, so pass through just to trim it like the others
        const notes = Object.fromEntries(Object.entries(tyndale.sources_to_dist(id))
            .map(([book, data]) => [book, map_note_bodies(data, body => body)]))

        // Convert to Typst first and confirm every note compiles before writing anything
        const typst_books = Object.fromEntries(Object.keys(notes).map(
            book => [book, notes_to_typst(notes[book]!)]))
        check_typst_snippets(Object.values(typst_books).flatMap(notes_typst_snippets),
            default_notes_typst_definitions)

        // Separate into individual books
        const html_dir = join('dist', 'notes', id, 'html')
        const txt_dir = join('dist', 'notes', id, 'txt')
        const typst_dir = join('dist', 'notes', id, 'typst')
        mkdir_exist(html_dir)
        mkdir_exist(txt_dir)
        mkdir_exist(typst_dir)
        for (const book of Object.keys(notes)){
            write_json(join(html_dir, `${book}.json`), notes[book])
            // Also write plain text and Typst (for print/PDF) versions
            write_json(join(txt_dir, `${book}.json`), notes_to_txt(notes[book]!))
            write_json(join(typst_dir, `${book}.json`), typst_books[book])
        }
    }
}


// Apply a conversion to every note body, trimming the result so no format starts or ends a
// body with whitespace (a trailing paragraph break breaks consumers like Typst footnotes)
function map_note_bodies(notes:NotesData, convert:(body:string) => string):NotesData{
    const verses:NotesData['verses'] = {}
    for (const ch in notes.verses){
        verses[ch] = {}
        for (const verse in notes.verses[ch]){
            verses[ch]![verse] = convert(notes.verses[ch]![verse]!).trim()
        }
    }
    return {
        notes_id: notes.notes_id,
        book: notes.book,
        verses,
        ranges: notes.ranges.map(range => ({...range, contents: convert(range.contents).trim()})),
    }
}


// Convert HTML notes to plain text
function notes_to_txt(notes:NotesData):NotesData{
    return map_note_bodies(notes, body => html_to_text(body, {wordwrap: false}))
}


// Convert HTML notes to Typst markup (for compiling to print/PDF)
function notes_to_typst(notes:NotesData):NotesData{
    return map_note_bodies(notes, html_note_to_typst)
}


// List every note body in a book with a reference label, for compile checking
function notes_typst_snippets(notes:NotesData):TypstSnippet[]{
    const prefix = `${notes.notes_id} ${notes.book}`
    const snippets:TypstSnippet[] = notes.ranges.map(range => ({
        label: `${prefix} ${range.start_chapter}:${range.start_verse}-`
            + `${range.end_chapter}:${range.end_verse}`,
        body: range.contents,
    }))
    for (const ch in notes.verses){
        for (const verse in notes.verses[ch]){
            snippets.push({label: `${prefix} ${ch}:${verse}`, body: notes.verses[ch]![verse]!})
        }
    }
    return snippets
}
