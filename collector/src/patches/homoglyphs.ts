// Fix lookalike letters from another script typed into a word (e.g. Cyrillic "е" in a Latin word),
// which render identically but break search, spell-check and font shaping

type Script = 'Latin'|'Cyrillic'|'Greek'


const scripts:Script[] = ['Latin', 'Cyrillic', 'Greek']
const script_regex:Record<Script, RegExp> = {
    Latin: /\p{Script=Latin}/u,
    Cyrillic: /\p{Script=Cyrillic}/u,
    Greek: /\p{Script=Greek}/u,
}


// Visually identical pairs, usable in both directions
const latin_cyrillic = 'AА BВ CС EЕ HН IІ JЈ KК MМ OО PР TТ XХ aа cс eе iі jј oо pр xх yу'
const latin_greek = 'AΑ BΒ EΕ HΗ IΙ KΚ MΜ NΝ OΟ PΡ TΤ XΧ YΥ ZΖ oο uυ'

// One-way: Uyghur Latin letters left over from transliteration map to the Cyrillic letter they
// stand for (not their closest lookalike, e.g. Ⱨ is h so Һ rather than Ң)
const latin_to_cyrillic_extra = 'ⱩҚ ⱪқ ⱧҺ ⱨһ'


// Build a {from: to} lookup for each (source script → target script) direction
function build_tables():Record<Script, Record<Script, Record<string, string>>>{
    const tables:Record<Script, Record<Script, Record<string, string>>> = {
        Latin: {Latin: {}, Cyrillic: {}, Greek: {}},
        Cyrillic: {Latin: {}, Cyrillic: {}, Greek: {}},
        Greek: {Latin: {}, Cyrillic: {}, Greek: {}},
    }
    const add = (pairs:string, from:Script, to:Script, both:boolean) => {
        // Each space-separated entry is exactly two code points (from, to)
        for (const [a, b] of pairs.split(' ').map(pair => [...pair] as [string, string])){
            tables[from][to][a] = b
            if (both){
                tables[to][from][b] = a
            }
        }
    }
    add(latin_cyrillic, 'Latin', 'Cyrillic', true)
    add(latin_greek, 'Latin', 'Greek', true)
    add(latin_to_cyrillic_extra, 'Latin', 'Cyrillic', false)
    return tables
}
const tables = build_tables()


// Get the script of a single character (undefined if not one we handle, e.g. a combining mark)
function script_of(char:string):Script|undefined{
    return scripts.find(script => script_regex[script].test(char))
}


// Count letters per script within some text
function count_scripts(text:string):Record<Script, number>{
    const counts:Record<Script, number> = {Latin: 0, Cyrillic: 0, Greek: 0}
    for (const char of text){
        const script = script_of(char)
        if (script){
            counts[script] += 1
        }
    }
    return counts
}


// Convert a char to the target script, comparing its base letter so diacritics carry over
// (e.g. Cyrillic "ѐ" → Latin "è"); returns undefined if it has no lookalike
function convert_char(char:string, from:Script, to:Script):string|undefined{
    const direct = tables[from][to][char]
    if (direct){
        return direct
    }
    const [base, ...marks] = [...char.normalize('NFD')]
    const mapped = base && marks.length ? tables[from][to][base] : undefined
    return mapped ? (mapped + marks.join('')).normalize('NFC') : undefined
}


// Convert every letter of a word to the target script, or undefined if any lacks a lookalike
function convert_word(word:string, target:Script):string|undefined{
    let fixed = ''
    for (const char of word){
        const script = script_of(char)
        if (!script || script === target){
            fixed += char
            continue
        }
        const converted = convert_char(char, script, target)
        if (!converted){
            return undefined
        }
        fixed += converted
    }
    return fixed
}


// Fix a single mixed-script word, preferring the book's script (so short words like "саi" in a
// Latin text don't follow their own majority), else the word's majority script (e.g. a Greek word
// quoted in an English book). Left untouched if neither works (e.g. an attached "WH" siglum).
function fix_word(word:string, book_script:()=>Script):string{
    const counts = count_scripts(word)
    const present = scripts.filter(script => counts[script])
    if (present.length < 2){
        return word
    }

    // A leading Roman numeral is legitimately Latin (e.g. Uyghur "IIдин" = "II-din")
    if (/^[IVXLC]{2,}/.test(word)){
        return word
    }

    const max = Math.max(...present.map(script => counts[script]))
    const leaders = present.filter(script => counts[script] === max)
    const candidates = [book_script(), ...(leaders.length === 1 ? leaders : [])]
    for (const target of candidates.filter(script => counts[script])){
        const fixed = convert_word(word, target)
        if (fixed){
            return fixed
        }
    }
    return word
}


// Fix homoglyphs in every word of a raw USX or USFM source, skipping XML tags / USFM markers.
// Idempotent: a fixed word is no longer mixed-script so is never touched again.
export function fix_homoglyphs(contents:string):string{

    // Fast path: no word can mix scripts unless at least two scripts occur somewhere
    const present = scripts.filter(script => script_regex[script].test(contents))
    if (present.length < 2){
        return contents
    }

    // Tags/markers are matched first so their (ASCII) names are passed through untouched
    const is_usx = contents.trimStart().startsWith('<')
    const skip = is_usx ? '<[^>]*>' : '\\\\[A-Za-z0-9-]+\\*?'
    const token_regex = new RegExp(`${skip}|[\\p{L}\\p{M}]+`, 'gu')

    // The book's dominant script breaks ties within short words (e.g. Russian "вo"), computed
    // lazily as most books never need it
    let book_script:Script|undefined
    const get_book_script = ():Script => {
        if (!book_script){
            const counts = count_scripts(contents.replace(new RegExp(skip, 'g'), ''))
            book_script = scripts.reduce((a, b) => counts[b] > counts[a] ? b : a)
        }
        return book_script
    }

    return contents.replace(token_regex, token =>
        token.startsWith('<') || token.startsWith('\\') ? token : fix_word(token, get_book_script))
}
