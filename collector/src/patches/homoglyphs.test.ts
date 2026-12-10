
import {describe, it} from 'vitest'

import {fix_homoglyphs} from './homoglyphs'
import {pre_convert} from './generic'


// Cyrillic/Greek letters spelled as escapes so the expectations are unambiguous to read
const cyr = {a: 'а', c: 'с', e: 'е', i: 'і', o: 'о', p: 'р',
    C: 'С', E: 'Е', K: 'К', KD: 'Қ', H: 'Һ', A_breve: 'Ӑ'}
const grk = {o: 'ο', A: 'Α', I: 'Ι', u: 'υ', O: 'Ο'}


describe('fix_homoglyphs', () => {

    it("Replaces Cyrillic lookalikes in Latin words, preferring the book's script", ({expect}) => {
        // "саi" has a Cyrillic majority but the book is Latin, so it becomes Latin
        const usx = `<usx version="3.0"><para style="p">b${cyr.a}m ${cyr.c}${cyr.a}i `
            + `${cyr.C}ine</para></usx>`
        expect(fix_homoglyphs(usx)).toEqual(
            '<usx version="3.0"><para style="p">bam cai Cine</para></usx>')
    })

    it("Replaces Latin lookalikes in Cyrillic words, even on a tie", ({expect}) => {
        const usfm = `\\v 1 в${'o'} ${'c'}ьв. ${'C'}тефана`
        expect(fix_homoglyphs(usfm)).toEqual(`\\v 1 в${cyr.o} ${cyr.c}ьв. ${cyr.C}тефана`)
    })

    it("Uses the word's own script for a foreign word quoted in another script", ({expect}) => {
        const usfm = `\\v 1 the word ${grk.o}ἰκ${grk.o}uμένη is Greek`
        expect(fix_homoglyphs(usfm)).toEqual(
            `\\v 1 the word ${grk.o}ἰκ${grk.o}${grk.u}μένη is Greek`)
    })

    it("Replaces Greek lookalikes in Latin words", ({expect}) => {
        expect(fix_homoglyphs(`\\v 1 ${grk.A}rba ${grk.I}š`)).toEqual('\\v 1 Arba Iš')
    })

    it("Maps Uyghur Latin letters to the Cyrillic letter they stand for", ({expect}) => {
        expect(fix_homoglyphs('\\v 1 Ⱪананий Ⱨаким'))
            .toEqual(`\\v 1 ${cyr.KD}ананий ${cyr.H}аким`)
    })

    it("Keeps diacritics when replacing a precomposed letter", ({expect}) => {
        expect(fix_homoglyphs(`\\v 1 ${cyr.A_breve}p'is ok`)).toEqual("\\v 1 Ăp'is ok")
        expect(fix_homoglyphs('\\v 1 окô око')).toEqual(`\\v 1 ок${cyr.o}̂ око`)
    })

    it("Leaves words alone when a foreign letter has no lookalike", ({expect}) => {
        const usfm = '\\v 1 τινεςWH λόγος ΘS text'
        expect(fix_homoglyphs(usfm)).toEqual(usfm)
    })

    it("Leaves a leading Roman numeral in a Cyrillic word alone", ({expect}) => {
        const usfm = '\\v 1 Агриппа хан IIдин Павлус'
        expect(fix_homoglyphs(usfm)).toEqual(usfm)
    })

    it("Never touches USX tags or USFM markers", ({expect}) => {
        const usx = '<usx version="3.0"><para style="p">Москва</para></usx>'
        expect(fix_homoglyphs(usx)).toEqual(usx)
        const usfm = '\\p \\v 1 \\nd Москва\\nd* \\w слово|lemma="x"\\w*'
        expect(fix_homoglyphs(usfm)).toEqual(usfm)
    })

    it("Leaves single-script text untouched and is idempotent", ({expect}) => {
        const plain = '\\v 1 Plain English text'
        expect(fix_homoglyphs(plain)).toBe(plain)
        const once = fix_homoglyphs(`\\v 1 ${cyr.p}${cyr.e}cu ${cyr.E}lining`)
        expect(once).toEqual('\\v 1 pecu Elining')
        expect(fix_homoglyphs(once)).toEqual(once)
    })
})


describe('pre_convert homoglyphs', () => {

    it("Applies the fix to ordinary translations", ({expect}) => {
        expect(pre_convert('nme_nz', 'lev', `\\v 1 b${cyr.a}m`)).toEqual('\\v 1 bam')
    })

    it("Exempts translations whose orthography mixes scripts", ({expect}) => {
        const usfm = '\\v 1 "Bԑԑ'
        expect(pre_convert('yns_seed', 'act', usfm)).toEqual(usfm)
        expect(pre_convert('kca_khpb', 'act', '\\v 1 нŏх')).toEqual('\\v 1 нŏх')
    })
})
