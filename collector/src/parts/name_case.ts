
import type {BookNames, TxtContent} from './shared_types.js'


// What was needed to recase a translation's all-caps book names, for redoing with more sources
export interface NameRecasing {
    lang:string
    raw_names:Record<string, BookNames>  // Book names before recasing
    word_cases:WordCases  // Casing of the words of the all-caps names, as found in the text
    fields:string[]  // Fields recased, e.g. "1co.long"
}


// A word: a run of letters/marks, allowing internal apostrophes (e.g. "N'gombe")
const word_regex = /[\p{L}\p{M}]+(?:['’ʼ][\p{L}\p{M}]+)*/gu

// Plain ASCII lowercase word
const ascii_regex = /^[a-z]+$/

// Roman numerals (or Greek numeral letters) that number a book, e.g. "I BITRUS", "ΙΩΑΝΝΟΥ Α΄"
const numeral_regex = /^(I{1,3}|IV|[ΑΒΓ])$/

// English words left lowercase in title case (unless first)
const english_minor = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in',
    'into', 'nor', 'of', 'on', 'or', 'the', 'to', 'unto', 'with'])


// Whether text is entirely uppercase (with at least two cased letters, so "I" or "1 P" don't count)
export function is_all_caps(text:string):boolean{
    const cased = Array.from(text).filter(char => char.toLowerCase() !== char.toUpperCase())
    return cased.length >= 2 && text === text.toUpperCase()
}


// Uppercase just the first character
// NOTE Uppercases only the base letter, as e.g. "ᾆ".toUpperCase() expands to two letters "ἎΙ"
function capitalise(word:string):string{
    const [first = '', ...rest] = Array.from(word)
    const [base = '', ...marks] = Array.from(first.normalize('NFD'))
    return (base.toUpperCase() + marks.join('')).normalize('NFC') + rest.join('')
}


// Lowercase without diacritics (e.g. Greek all-caps text conventionally omits accents)
function strip_marks(text:string):string{
    return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}


// Letters/digits only, lowercased and without diacritics, for loose comparison
function simplify(text:string):string{
    return strip_marks(text).replace(/[^\p{L}\d]/gu, '')
}


// The form with the highest count
function most_common(forms:Map<string, number>):string{
    return [...forms.entries()].reduce((a, b) => b[1] > a[1] ? b : a)[0]
}


// Tally of how each word is cased in some text, to recover proper casing for all-caps names
export class WordCases {

    _exact = new Map<string, Map<string, number>>()  // Keyed by lowercase
    _stripped = new Map<string, Map<string, number>>()  // Keyed by lowercase sans diacritics
    _wanted:Set<string>|null = null  // Keys of the only words worth tallying (null for all)

    // Optionally only tally the words within the given names (as a whole Bible is a lot of words)
    constructor(wanted_names?:string[]){
        if (wanted_names){
            this._wanted = new Set()
            for (const name of wanted_names){
                for (const [word] of name.matchAll(word_regex)){
                    this._wanted.add(word.toLowerCase())
                    this._wanted.add(strip_marks(word))
                }
            }
        }
    }

    // Count the casing of every word in the text (ignoring all-caps words as they carry no info)
    add_text(text:string):void{
        // NOTE Hot loop over a whole Bible, so uses match() and avoids slow diacritic stripping
        for (const word of text.match(word_regex) ?? []){
            const lower = word.toLowerCase()
            const ascii = ascii_regex.test(lower)
            if (this._wanted && !this._wanted.has(lower)
                    && (ascii || !this._wanted.has(strip_marks(word)))){
                continue
            }
            if (!is_all_caps(word)){
                WordCases._tally(this._exact, lower, word)
                WordCases._tally(this._stripped, ascii ? lower : strip_marks(word), word)
            }
        }
    }

    // Count the casing of every string in a book's txt contents (verses, headings, notes)
    add_contents(contents:TxtContent[][][]):void{
        // Joined so the word regex runs once (much faster than once per part)
        this.add_text(contents.flat(2).map(part => typeof part === 'string' ? part : part.contents)
            .join('\n'))
    }

    // The most common casing of the given word (falling back to ignoring diacritics), if seen
    best(word:string):string|undefined{
        const exact = this._exact.get(word.toLowerCase())
        if (exact){
            return most_common(exact)
        }
        const stripped = this._stripped.get(strip_marks(word))
        if (!stripped){
            return undefined
        }
        // Choose the most common spelling ignoring accents but not iota subscripts (as they change
        // the word, e.g. "ἐπιστολή" vs dative "ἐπιστολῇ"), then its most common accentuation
        const spellings = new Map<string, Map<string, number>>()
        for (const [form, count] of stripped){
            const key = form.normalize('NFD').replace(/(?!\u0345)\p{M}/gu, '').toLowerCase()
            const forms = spellings.get(key) ?? new Map<string, number>()
            spellings.set(key, forms.set(form, count))
        }
        const total = (forms:Map<string, number>) => [...forms.values()].reduce((a, b) => a + b)
        return most_common([...spellings.values()].reduce((a, b) => total(b) > total(a) ? b : a))
    }

    // Increment the count of a form under the given key
    static _tally(counts:Map<string, Map<string, number>>, key:string, word:string):void{
        let forms = counts.get(key)
        if (!forms){
            forms = new Map()
            counts.set(key, forms)
        }
        forms.set(word, (forms.get(word) ?? 0) + 1)
    }
}


// Recase an all-caps name, taking each word's casing from the first source that has seen it
// NOTE First word is always capitalised; numerals at either end of numbered books are kept;
//      English uses title case rather than the text's sentence case
export function recase_name(name:string, sources:WordCases[], numbered:boolean,
        lang:string):string{
    const matches = [...name.matchAll(word_regex)]
    let result = ''
    let prev_end = 0
    matches.forEach((match, i) => {
        const word = match[0]
        let cased = word
        if (!(numbered && (i === 0 || i === matches.length - 1) && numeral_regex.test(word))){
            // Words never seen are assumed to be proper nouns (i.e. title cased)
            const found = sources.map(source => source.best(word)).find(form => form)
            cased = found ?? word.toLowerCase()
            if (lang === 'eng' && i > 0 && english_minor.has(cased.toLowerCase())){
                cased = cased.toLowerCase()
            } else if (!found || i === 0 || lang === 'eng'){
                cased = capitalise(cased)
            }
        }
        result += name.slice(prev_end, match.index) + cased
        prev_end = match.index + word.length
    })
    return result + name.slice(prev_end)
}


// Recase any all-caps fields of a book's names in place, returning the fields changed
// NOTE An all-caps abbrev is only recased when it is the start of the name (e.g. "1TE" for
//      "1 Tesalonicenses"), as otherwise it is likely a deliberate initialism (e.g. "KTH")
export function fix_book_names_case(names:BookNames, book:string, lang:string,
        sources:WordCases[]):(keyof BookNames)[]{
    const numbered = /^\d/.test(book)
    const fixed:(keyof BookNames)[] = []
    const original_normal = names.normal
    for (const field of ['normal', 'long'] as const){
        if (is_all_caps(names[field])){
            names[field] = recase_name(names[field], sources, numbered, lang)
            fixed.push(field)
        }
    }
    if (is_all_caps(names.abbrev)){
        if (simplify(names.abbrev) === simplify(original_normal)){
            names.abbrev = names.normal  // Same as the name so reuse its casing
            fixed.push('abbrev')
        } else if (simplify(names.normal).startsWith(simplify(names.abbrev))){
            names.abbrev = recase_name(names.abbrev, [], numbered, lang)
            fixed.push('abbrev')
        }
    }
    return fixed
}


// Recase all-caps fields of every book's names in place, returning the fields changed
export function recase_book_names(book_names:Record<string, BookNames>, lang:string,
        sources:WordCases[]):string[]{
    return Object.entries(book_names).flatMap(([book, names]) =>
        fix_book_names_case(names, book, lang, sources).map(field => `${book}.${field}`))
}


// Recase a translation's all-caps book names in place, using its text and other names' casing
export function recase_native_names(book_names:Record<string, BookNames>,
        all_contents:TxtContent[][][][], lang:string):NameRecasing|null{
    const names_list = Object.values(book_names)
    const all_caps = names_list.flatMap(names =>
        [names.normal, names.long, names.abbrev].filter(is_all_caps))
    if (!all_caps.length){
        return null
    }

    // Learn the casing of the all-caps names' words from the text and the properly cased names
    const word_cases = new WordCases(all_caps)
    for (const contents of all_contents){
        word_cases.add_contents(contents)
    }
    for (const names of names_list){
        for (const name of [names.normal, names.long]){
            if (!is_all_caps(name)){
                word_cases.add_text(name)
            }
        }
    }

    const raw_names = structuredClone(book_names)
    const fields = recase_book_names(book_names, lang, [word_cases])
    return {lang, raw_names, word_cases, fields}
}
