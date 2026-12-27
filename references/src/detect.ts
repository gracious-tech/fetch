
import {PassageReference, BookNamesArg} from './passage.js'
import {cjk_chapter_marks, cjk_number_prefixes, cjk_range_seps, cjk_range_seps_unspaced,
    cjk_verse_marks} from './data.js'


export interface PassageReferenceMatch {
    ref:PassageReference
    text:string
    index:number
    index_from_prev_match:number
    whole:boolean
}


// Regex strings used for identifying passage references in blocks of text
// NOTE Allow two spaces but no more, to be forgiving but not match weird text
const regex_verse_sep = '[:：\\.]'
const regex_range_sep =
    `(?: ? ?[\\p{Dash}${cjk_range_seps}] ? ?|[${cjk_range_seps_unspaced}])`
const regex_book_num_prefix = '(?:(?:[123]|I{1,3}) ? ?)?'
const regex_book_name_tmpl = '\\p{Letter}[\\p{Letter}\\p{Dash} ]{MIN_MID,16}END_LETTER\\.? ? ?'

// Chapter and verse can be separated by either a symbol (5:14) or a chapter marker (5章14)
const regex_chapter_mark = `[${cjk_chapter_marks}]`
const regex_verse_mark = `[${cjk_verse_marks}]`
const regex_num_prefix = `(?:[${cjk_number_prefixes}] ?)?`
const regex_any_sep = `(?:${regex_verse_sep}|${regex_chapter_mark})`
const regex_integer_with_opt_sep =
    `${regex_num_prefix}\\d{1,3}[abc]?`
    + `(?: ? ?${regex_any_sep} ? ?${regex_num_prefix}\\d{1,3}[abc]?| ?${regex_chapter_mark})?`
const regex_range_end = `(?:${regex_range_sep}${regex_integer_with_opt_sep})?`
const regex_trailing = '(?![\\d\\p{Letter}@#$%])'  // Doesn't make sense to be followed by these

// CJK text often has no spaces, so the next word can directly follow the reference
// It's then only a reference if it ends with a marker (5章14節) or has a symbol separator (5:14)
const regex_range_start =
    `(?:${regex_integer_with_opt_sep} ?${regex_verse_mark}?${regex_range_sep})?`
const regex_chapter = `${regex_num_prefix}\\d{1,3} ?${regex_chapter_mark}`
const regex_not_mid_range = `(?!${regex_range_sep}\\d)`

// Ends with a verse marker (5章14節)
const regex_ref_verse_mark = `${regex_range_start}${regex_num_prefix}`
    + `(?:\\d{1,3} ? ?${regex_any_sep} ? ?${regex_num_prefix})?\\d{1,3}[abc]? ?${regex_verse_mark}`
// Has a symbol separator and followed by a word (5:14を)
// NOTE Period not allowed as separator here since could be a decimal number (e.g. 1.5人)
const regex_ref_symbol = `\\d{1,3} ? ?[:：] ? ?\\d{1,3}${regex_range_end}${regex_not_mid_range}`
    + '(?=[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}])'
// Only has a chapter marker (5章14), so ensure the last number isn't for something else (5章 3.5人)
const regex_ref_chapter_mark = `${regex_range_start}${regex_chapter}`
    + `(?: ? ?${regex_num_prefix}\\d{1,3}[abc]?)?${regex_range_end}`
    + `${regex_trailing}${regex_not_mid_range}(?!\\.\\d)`
// Ends with a chapter marker (5章)
const regex_ref_chapter = `${regex_range_start}${regex_chapter}`
// Has no markers (5:14)
const regex_ref_plain = `${regex_integer_with_opt_sep}${regex_range_end}${regex_trailing}`

// All of the forms that chapters and verses can take
// WARN Order matters as the first that matches is used
const regex_verse_range = `(?:${regex_ref_verse_mark}|${regex_ref_symbol}`
    + `|${regex_ref_chapter_mark}|${regex_ref_chapter}|${regex_ref_plain})`

const regex_between_ranges = ' ? ?[,;，；、] ? ?'
const regex_additional_range = regex_between_ranges + '(' + regex_verse_range + ')'


// Detect the text and position of passage references in a block of text
// Whole books aren't detected (e.g. Philemon) only references with a range (e.g. Philemon 1)
export function* detect_references(text:string, book_names?:BookNamesArg,
        exclude_book_names?:string[], min_chars=2, match_from_start=true)
        :Generator<PassageReferenceMatch, null, undefined>{

    // Shortcut for calling from_string
    const from_string = (value:string) => {
        return PassageReference.from_string(value, book_names, exclude_book_names, min_chars,
            match_from_start)
    }

    // Generate regexs with dynamic value based on min_chars for book name
    // MIN_MID is -2 as first and last char already specified
    // END_LETTER is not present if min_chars is 1
    const regex_book_name = regex_book_name_tmpl
        .replace('MIN_MID', String(Math.max(0, min_chars - 2)))
        .replace('END_LETTER', min_chars > 1 ? '\\p{Letter}' : '')
    const regex_complete =
        regex_book_num_prefix + regex_book_name + regex_verse_range
    const regex_book_check =
        `${regex_between_ranges}(?![${cjk_number_prefixes}] ?\\d)`  // e.g. 第5章 isn't a book
        + '(' + regex_book_num_prefix + regex_book_name + ')'

    // Create regex (will manually manipulate lastIndex property of it)
    const regex = new RegExp(regex_complete, 'uig')

    // Keep track of end of last match
    // This is useful for callers to know if they modify the text as they go (changing its length)
    let end_of_prev_match = 0

    // Loop until find a valid ref (not all regex matches will be valid)
    while (true){
        const match = regex.exec(text)
        if (!match){
            return null  // Either no matches or no valid matches...
        }

        // Confirm match is actually a valid ref
        const ref = from_string(match[0])
        if (ref && ref.args_valid){
            yield {
                ref,
                text: match[0],
                index: match.index,
                index_from_prev_match: match.index - end_of_prev_match,
                whole: true,
            }
            end_of_prev_match = match.index + match[0].length

            // See if additional ranges immediately after this ref
            // WARN Sticky flag 'y' needed to ensure match is at start of lastIndex
            const add_regex = new RegExp(regex_additional_range, 'uiy')
            add_regex.lastIndex = regex.lastIndex  // Move up to where main regex is up to

            // Additional refs all have same book as main ref, but chapter may change, so track
            let prev_end_chapter = ref.end_chapter

            while (true){

                // If followed by a valid book name, skip check for additional ranges
                // E.g. (John 1:1,3, 3 John 1)
                // WARN Sticky flag 'y' needed to ensure match is at start of lastIndex
                const book_look_ahead = new RegExp(regex_book_check, 'uiy')
                book_look_ahead.lastIndex = add_regex.lastIndex
                const possible_book = book_look_ahead.exec(text)
                if (possible_book && from_string(possible_book[1]!)){
                    break
                }

                const add_match = add_regex.exec(text)
                if (!add_match){
                    break
                }

                // Since this regex uses a capture group, need to get index of capture
                const add_match_real_index = add_match.index + add_match[0].indexOf(add_match[1]!)

                // Confirm valid ref, prefixing with book (and opt end chapter) from main ref
                let prefix = ref.book
                const has_verse_sep = new RegExp(regex_any_sep).test(add_match[1]!)
                const has_verse_mark = new RegExp(regex_verse_mark).test(add_match[1]!)
                if (!has_verse_sep && (has_verse_mark
                        || ['verse', 'range_verses', 'range_multi'].includes(ref.type))){
                    prefix += `${prev_end_chapter}:`
                }
                const add_ref = from_string(prefix + add_match[1]!)
                if (!add_ref || !add_ref.args_valid){
                    break
                }
                yield {
                    ref: add_ref,
                    text: add_match[1]!,
                    index: add_match_real_index,
                    index_from_prev_match: add_match_real_index - end_of_prev_match,
                    whole: false,
                }
                end_of_prev_match = add_match_real_index + add_match[1]!.length
                prev_end_chapter = add_ref.end_chapter

                // Move main regex up to where successful additional ranges regex is up to
                // NOTE A successful sticky match always advances, so this only ever moves forward
                regex.lastIndex = add_regex.lastIndex
            }

        } else {
            // If invalid, try next word as match might still have included a partial ref
            // e.g. "in 1 Corinthians 9" -> "in 1" -> "1 Corinthians 9"
            const chars_to_next_word = match[0].indexOf(' ', 1)
            if (chars_to_next_word >= 1){
                // Backtrack to exclude just first word of previous match
                regex.lastIndex -= (match[0].length - chars_to_next_word - 1)
            }
        }
    }
}
