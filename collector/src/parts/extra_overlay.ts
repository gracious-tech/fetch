
import {join} from 'node:path'
import {existsSync} from 'node:fs'

import {book_names_english, book_abbrev_english} from '@gracious.tech/bible-references'

import {build_native_extra} from './sections.js'
import {WordCases, recase_book_names} from './name_case.js'
import {read_json, write_json, list_dirs} from './utils.js'
import {translation_source_meta} from './schemas.js'

import type {TranslationSourceMeta} from './types.js'
import type {NameRecasing} from './name_case.js'
import type {DistTranslationExtra} from './shared_types.js'


// Whether a book has roughly a heading per chapter, tolerating some that share or lack one
// (chapter_headings has an unused index 0)
function has_per_chapter_headings(extra:DistTranslationExtra, book:string):boolean{
    return extra.sections[book]!.length * 2 >= extra.chapter_headings[book]!.length - 1
}


export function build_extra_overlay(){
    // Fill each translation's missing extra.json data from same-language sibling translations, and
    // force English translations' book normal/abbrev names to the canonical reference set
    // NOTE Donor data is always the freshly-recomputed native extra (never on-disk extra.json), so
    // repeat runs are idempotent and borrowed data is never re-borrowed by a third translation

    const bibles_dist = join('dist', 'bibles')
    if (!existsSync(bibles_dist)){
        return
    }
    const ids = list_dirs(bibles_dist)

    // Build native extra and load source meta for every translation up front
    const natives:Record<string, DistTranslationExtra> = {}
    const recasings:Record<string, NameRecasing> = {}
    const metas:Record<string, TranslationSourceMeta> = {}
    for (const id of ids){
        const native = build_native_extra(join(bibles_dist, id))
        natives[id] = native.extra
        if (native.recasing){
            recasings[id] = native.recasing
        }
        const meta_path = join('sources', 'bibles', id, 'meta.json')
        if (existsSync(meta_path)){
            metas[id] = read_json(meta_path, translation_source_meta)
        }
    }

    // Recase all-caps names again with help from same-language names that were never all-caps,
    // for words the translation's own text lacks (e.g. Greek "Κορινθίους" isn't in the NT text)
    const lang_key = (id:string) => `${id.slice(0, 3)}-${metas[id]?.script ?? ''}`
    const name_vocabs:Record<string, WordCases> = {}
    for (const id of ids){
        for (const [book, names] of Object.entries(natives[id]!.book_names)){
            for (const field of ['normal', 'long'] as const){
                if (names[field] && !recasings[id]?.fields.includes(`${book}.${field}`)){
                    name_vocabs[lang_key(id)] ??= new WordCases()
                    name_vocabs[lang_key(id)]!.add_text(names[field])
                }
            }
        }
    }
    for (const [id, recasing] of Object.entries(recasings)){
        const vocab = name_vocabs[lang_key(id)]
        if (vocab){
            const book_names = structuredClone(recasing.raw_names)
            recase_book_names(book_names, recasing.lang, [recasing.word_cases, vocab])
            natives[id]!.book_names = book_names
        }
    }

    // Track how much was actually borrowed (so the summary reflects reality)
    let filled_name_fields = 0
    let filled_heading_books = 0
    const affected_translations = new Set<string>()
    let canonical_name_fields = 0
    const canonical_translations = new Set<string>()

    // Fill each translation's gaps from its same-language donors
    for (const id of ids){
        const native = natives[id]!
        const lang = id.slice(0, 3)

        // Skip translations with no converted books
        if (!Object.keys(native.book_names).length){
            continue
        }

        // Order same-language-and-script donors: those tagged 'recommended' first, then most recent
        const script = metas[id]?.script
        const donors = ids.filter(other => other !== id && other.slice(0, 3) === lang
            && metas[other]?.script === script)
        donors.sort((a, b) => {
            const a_rec = metas[a]?.tags.includes('recommended') ? 1 : 0
            const b_rec = metas[b]?.tags.includes('recommended') ? 1 : 0
            if (a_rec !== b_rec){
                return b_rec - a_rec
            }
            return (metas[b]?.year ?? 0) - (metas[a]?.year ?? 0)
        })

        // Start from native data and overlay any borrowed data
        const final:DistTranslationExtra = structuredClone(native)

        // Consider every book this translation actually has
        for (const book of Object.keys(native.book_names)){

            // Borrow each book name field independently from the best donor that has it
            // (e.g. fill a missing abbrev even when normal is present, possibly from a different
            // donor than the one supplying another field)
            for (const field of ['normal', 'long', 'abbrev'] as const){
                if (native.book_names[book]![field]){
                    continue
                }
                // English 'normal'/'abbrev' are overwritten with canonical data below regardless,
                // so borrowing here would only be discarded (canonical has no 'long' equivalent)
                if (lang === 'eng' && field !== 'long' && book in book_names_english){
                    continue
                }
                for (const donor of donors){
                    const donor_value = natives[donor]!.book_names[book]?.[field]
                    if (donor_value){
                        final.book_names[book]![field] = donor_value
                        filled_name_fields += 1
                        affected_translations.add(id)
                        break
                    }
                }
            }

            // Borrow headings (sections + chapter_headings together) if book has no real sections,
            // preferring a donor with at least a heading per chapter (e.g. per psalm rather than
            // only the five psalter book divisions)
            // NOTE Both come from the same donor so the client's null-heading merge stays valid
            if (!native.sections[book]!.length){
                const with_sections = donors.filter(d => natives[d]!.sections[book]?.length)
                const donor = with_sections.find(d => has_per_chapter_headings(natives[d]!, book))
                    ?? with_sections[0]
                if (donor){
                    final.sections[book] = structuredClone(natives[donor]!.sections[book]!)
                    final.chapter_headings[book] =
                        structuredClone(natives[donor]!.chapter_headings[book]!)
                    filled_heading_books += 1
                    affected_translations.add(id)
                }
            }
        }

        // English translations: use the canonical name/abbreviation set rather than each source's
        // own vocabulary/formatting (e.g. eng_bsb's toc3 abbreviations are inconsistently cased
        // between Testaments), so switching between English translations shows a consistent book
        // list
        if (lang === 'eng'){
            for (const book of Object.keys(final.book_names)){
                const canonical_normal = book_names_english[book]
                const canonical_abbrev = book_abbrev_english[book]
                if (canonical_normal && final.book_names[book]!.normal !== canonical_normal){
                    final.book_names[book]!.normal = canonical_normal
                    canonical_name_fields += 1
                    canonical_translations.add(id)
                }
                if (canonical_abbrev && final.book_names[book]!.abbrev !== canonical_abbrev){
                    final.book_names[book]!.abbrev = canonical_abbrev
                    canonical_name_fields += 1
                    canonical_translations.add(id)
                }
            }
        }

        // Write the merged extra file (byte-identical to native when nothing was borrowed)
        write_json(join(bibles_dist, id, 'extra.json'), final)
    }

    // Report what was actually borrowed (may be nothing if no translation needed a sibling)
    console.info(`Filled ${filled_name_fields} book name field(s) and ${filled_heading_books} `
        + `book heading set(s) across ${affected_translations.size} translation(s) from siblings`)
    console.info(`Applied ${canonical_name_fields} canonical English name field(s) across `
        + `${canonical_translations.size} translation(s)`)
    const recased_lists = Object.values(recasings).map(recasing => recasing.fields)
        .filter(fields => fields.length)
    console.info(`Recased ${recased_lists.flat().length} all-caps book name field(s) across `
        + `${recased_lists.length} translation(s)`)
}
