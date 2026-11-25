
import {describe, it} from 'vitest'

import {WordCases, fix_book_names_case, is_all_caps, recase_name} from './name_case.js'


// Word casing learnt from the given text
function cases(text:string):WordCases{
    const word_cases = new WordCases()
    word_cases.add_text(text)
    return word_cases
}


describe('is_all_caps', () => {

    it("Requires at least two cased letters, all uppercase", ({expect}) => {
        expect(is_all_caps("1 SAMUEL")).toBe(true)
        expect(is_all_caps("ΙΩΑΝΝΟΥ Α΄")).toBe(true)
        expect(is_all_caps("1 Samuel")).toBe(false)
        expect(is_all_caps("1 P")).toBe(false)
        expect(is_all_caps("")).toBe(false)
        expect(is_all_caps("मत्ती")).toBe(false)
    })
})


describe('WordCases', () => {

    it("Picks the most common casing, ignoring all-caps words", ({expect}) => {
        const word_cases = cases("Paul and paul and Paul AND John")
        expect(word_cases.best("PAUL")).toBe("Paul")
        expect(word_cases.best("AND")).toBe("and")
        expect(word_cases.best("PETER")).toBeUndefined()
    })

    it("Falls back to ignoring diacritics", ({expect}) => {
        expect(cases("τοῖς Κορινθίους").best("ΚΟΡΙΝΘΙΟΥΣ")).toBe("Κορινθίους")
    })

    it("Ignoring diacritics, prefers the most common spelling then accentuation", ({expect}) => {
        expect(cases("ἐπιστολῇ ἐπιστολῇ ἐπιστολὴ ἐπιστολή ἐπιστολή").best("ΕΠΙΣΤΟΛΗ"))
            .toBe("ἐπιστολή")
        expect(cases("ᾆσμα ᾆσμα Ἀσμὰ").best("ΑΣΜΑ")).toBe("ᾆσμα")
    })

    it("Only tallies the words of the wanted names when given", ({expect}) => {
        const word_cases = new WordCases(["ΠΡΟΣ ΚΟΡΙΝΘΙΟΥΣ", "1 PEDRO"])
        word_cases.add_text("πρὸς Κορινθίους λόγος Pedro said")
        expect(word_cases.best("ΚΟΡΙΝΘΙΟΥΣ")).toBe("Κορινθίους")
        expect(word_cases.best("ΠΡΟΣ")).toBe("πρὸς")
        expect(word_cases.best("PEDRO")).toBe("Pedro")
        expect(word_cases.best("ΛΟΓΟΣ")).toBeUndefined()
        expect(word_cases.best("SAID")).toBeUndefined()
    })

    it("Learns from verses, headings and notes", ({expect}) => {
        const word_cases = new WordCases()
        word_cases.add_contents([[], [[], ["verse"],
            [{type: 'heading', contents: "Heading", level: 2}, {type: 'note', contents: "note"}]]])
        expect(word_cases.best("VERSE")).toBe("verse")
        expect(word_cases.best("HEADING")).toBe("Heading")
        expect(word_cases.best("NOTE")).toBe("note")
    })
})


describe('recase_name', () => {

    it("Uses the text's casing, capitalising the first word and unknown words", ({expect}) => {
        const word_cases = cases("the letter of Pablo to his friends")
        expect(recase_name("THE LETTER OF PABLO TO FILEMON", [word_cases], false, 'xyz'))
            .toBe("The letter of Pablo to Filemon")
        expect(recase_name("1TE", [], true, 'xyz')).toBe("1Te")
    })

    it("Capitalises without expanding letters with iota subscripts", ({expect}) => {
        expect(recase_name("ΑΣΜΑ", [cases("ᾆσμα")], false, 'grc')).toBe("ᾎσμα")
    })

    it("Takes each word from the first source that has it", ({expect}) => {
        const sources = [cases("letter"), cases("Letter Romans")]
        expect(recase_name("ROMANS LETTER", sources, false, 'xyz')).toBe("Romans letter")
    })

    it("Keeps numerals at either end of numbered books only", ({expect}) => {
        expect(recase_name("I BITRUS", [], true, 'xyz')).toBe("I Bitrus")
        expect(recase_name("KINGS III", [], true, 'xyz')).toBe("Kings III")
        expect(recase_name("ΙΩΑΝΝΟΥ Α΄", [], true, 'grc')).toBe("Ιωαννου Α΄")
        expect(recase_name("II BITRUS II", [], false, 'xyz')).toBe("Ii Bitrus Ii")
    })

    it("Title cases English", ({expect}) => {
        expect(recase_name("THE FIRST EPISTLE OF PAUL TO THE CORINTHIANS",
            [cases("the first epistle of Paul to the Corinthians")], true, 'eng'))
            .toBe("The First Epistle of Paul to the Corinthians")
    })
})


describe('fix_book_names_case', () => {

    it("Recases all-caps fields, leaving others alone", ({expect}) => {
        const names = {normal: "1 Korinida", long: "KORINIDA GOI", abbrev: "1 Kor"}
        expect(fix_book_names_case(names, '1co', 'xyz', [cases("Korinida goi")]))
            .toEqual(['long'])
        expect(names).toEqual({normal: "1 Korinida", long: "Korinida goi", abbrev: "1 Kor"})
    })

    it("Recases abbreviations that start the name but keeps initialisms", ({expect}) => {
        const prefix = {normal: "1 TESALONICENSES", long: "", abbrev: "1TE"}
        expect(fix_book_names_case(prefix, '1th', 'spa', [])).toEqual(['normal', 'abbrev'])
        expect(prefix).toEqual({normal: "1 Tesalonicenses", long: "", abbrev: "1Te"})

        const initialism = {normal: "Kamapim Tok Hait", long: "", abbrev: "KTH"}
        expect(fix_book_names_case(initialism, 'rev', 'tpi', [])).toEqual([])
        expect(initialism.abbrev).toBe("KTH")
    })

    it("Reuses the name's casing for an abbreviation that is the whole name", ({expect}) => {
        const names = {normal: "ΠΡΟΣ ΚΟΡΙΝΘΙΟΥΣ Α", long: "", abbrev: "ΠΡΟΣ ΚΟΡΙΝΘΙΟΥΣ Α"}
        fix_book_names_case(names, '1co', 'grc', [cases("Πρὸς Κορινθίους")])
        expect(names.abbrev).toBe("Πρὸς Κορινθίους Α")
    })
})
