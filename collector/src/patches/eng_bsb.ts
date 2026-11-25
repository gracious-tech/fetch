// eng_bsb typography fixes for the DBL USX (BSB 5.24, DBL revision 4), reported upstream 2026-11
//
// Self-contained so it can be dropped once upstream corrects the text: delete this file, its test
// and the one call in specific.ts. Each rule only matches the broken form, so a corrected passage
// is simply left alone, and any single rule can be deleted on its own when its issue is fixed.


// USX fragments that text reads straight through: inline (char/ref) tags and whole footnotes
// NOTE Tempered so backtracking can never stretch one note across body text to a later </note>
const note = String.raw`<note\b[^>]*>(?:(?!</note>)[\s\S])*</note>`
const inline = String.raw`(?:</?(?:char|ref)\b[^>]*>)*`
const open_inline = String.raw`(?:<(?:char|ref)\b[^>]*>)*`
const close_or_note = String.raw`(?:${note}|</(?:char|ref)>)*`
const spaced_tokens = String.raw`(?: *(?:${note}|</?(?:char|ref)\b[^>]*>))*`


// Remove stray spaces between a char in `before` and a `mark`, looking through inline tags/notes
function drop_spaces_before(usx:string, before:string, mark:string):string{
    const regex = new RegExp(
        String.raw`([${before}])(${spaced_tokens}) +(${inline})(${mark})`, 'gu')
    const token_spaces = new RegExp(String.raw` *(${note}|<[^>]+>)`, 'g')
    return usx.replace(regex, (_m, prev:string, tokens:string, open:string, found:string) =>
        prev + tokens.replace(token_spaces, '$1') + open + found)
}


// Fix the typographic slips in one raw eng_bsb USX book
export function eng_bsb_typography(usx:string):string{

    // USX is pretty-printed; converters read each newline+indent between tags as a space
    // (e.g. "sons ; three" in footnotes, "Gershomites ," before a footnote caller)
    usx = usx.replace(/>[ \t]*\r?\n\s*</g, '><')

    // Leftover `’’` (formerly `[’’]`) markers for a quote left open at a chapter/section end
    usx = usx.replace(/\[?’’\]?/g, '')

    // Extra space before punctuation or a closing quote ("38,000 .", "flesh’ ?",
    // "house <note/> ?”", "again. ”", "“No, ”"), but not ". . ." ellipses
    usx = drop_spaces_before(usx, String.raw`\p{L}\p{N}’”)\]`, String.raw`[.,;:?!](?![.]| \.)`)
    usx = drop_spaces_before(usx, String.raw`\p{L}\p{N}.,;:?!’”`, String.raw`[”’](?!\p{L})`)
    usx = usx.replace(/([’”]) +\.\.\./g, '$1...')

    // Space after an opening quote ("‘ I")
    usx = usx.replace(new RegExp(String.raw`([“‘])(${inline}) +`, 'gu'), '$1$2')

    // Missing space before "(" ("Barnabas(meaning", "world.<note/>(This", "Harvest(see")
    usx = usx.replace(new RegExp(String.raw`([\p{L}\p{N}.,;:?!”’])(${close_or_note})`
        + String.raw`(${open_inline})\(`, 'gu'), '$1$2 $3(')

    // Missing space after , ; : ("LORD,which", "Hebrew,<note/>‘Saul")
    usx = usx.replace(new RegExp(String.raw`([,;:])(${close_or_note})`
        + String.raw`(${open_inline})([\p{L}“‘])`, 'gu'), '$1$2 $3$4')

    // Missing space after a sentence end ("web.<note/>Then", footnotes' "Him.Cited in")
    // NOTE Requires a capital/quote next so abbreviations like "i.e." stay intact
    usx = usx.replace(new RegExp(String.raw`(\p{Ll}[.?!])(${close_or_note})`
        + String.raw`(${open_inline})([\p{Lu}“‘])`, 'gu'), '$1$2 $3$4')

    // Missing space between two adjacent word elements ("even</char><char …>if")
    return usx.replace(/(\p{L})<\/char>(<char style="w"[^>]*>)(\p{L})/gu, '$1</char> $2$3')
}
