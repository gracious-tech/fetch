
import {describe, it} from 'vitest'

import {eng_bsb_typography} from './eng_bsb'


// Apply the fixes and strip markup (footnotes become "^") so assertions read as plain text
function text(usx:string):string{
    return eng_bsb_typography(usx)
        .replace(/<note\b[^>]*>(?:(?!<\/note>)[\s\S])*<\/note>/g, '^').replace(/<[^>]+>/g, '')
}


// Wrap a word in a Strong's word element
function w(word:string):string{
    return `<char style="w" strong="G1">${word}</char>`
}


const note = '<note caller="+" style="f"><char style="fr">1:1 </char>'
    + '<char style="ft">Or x</char></note>'


describe('eng_bsb_typography', () => {

    it("Drops pretty-print whitespace between tags", ({expect}) => {
        const usx = `<para style="p">${w('sons')}\n    <note caller="+" style="f">\n`
            + '      <char style="ft">Hebrew </char>\n      <char style="fqa">sons</char>\n'
            + '      <char style="ft">; three times</char>\n    </note>, then</para>'
        const out = eng_bsb_typography(usx)
        expect(out).not.toContain('\n')
        expect(out).toContain('sons</char><char style="ft">; three')
    })

    it("Removes leftover ’’ markers but keeps real closing quotes", ({expect}) => {
        expect(text('perfect.[’’]')).toEqual('perfect.')
        expect(text('perfect.’’')).toEqual('perfect.')
        expect(text('on it.’’’')).toEqual('on it.’')
    })

    it("Removes stray spaces before punctuation and closing quotes", ({expect}) => {
        expect(text(`${w('38,000')} . `)).toEqual('38,000. ')
        expect(text(`${w('flesh')}’${note} <char style="wj">?</char>`)).toEqual('flesh’^?')
        expect(text(`${w('house')} </char>${note} <char style="wj">?”</char>`)).toEqual('house^?”')
        expect(text(`again.${note} <char style="wj">”</char>`)).toEqual('again.^”')
        expect(text('“No, ” he said')).toEqual('“No,” he said')
        expect(text('‘From men’ ...”')).toEqual('‘From men’...”')
    })

    it("Removes a stray space after an opening quote", ({expect}) => {
        expect(text('‘ I will')).toEqual('‘I will')
    })

    it("Adds missing spaces around parentheses, punctuation and words", ({expect}) => {
        expect(text(`${w('Barnabas')}(${w('meaning')}`)).toEqual('Barnabas (meaning')
        expect(text(`world.${note}(This`)).toEqual('world.^ (This')
        expect(text(`${w('LORD')},${w('which')}`)).toEqual('LORD, which')
        expect(text(`Hebrew,${note}<char style="wj">‘Saul`)).toEqual('Hebrew,^ ‘Saul')
        expect(text(`web.${note}Then`)).toEqual('web.^ Then')
        expect(text(`${w('even')}${w('if')}`)).toEqual('even if')
    })

    it("Leaves correct text, ellipses and abbreviations unchanged", ({expect}) => {
        const clean = `<para style="p">${w('numbered')} . . . ${w('40,500')}. i.e., `
            + `the time${note}, “Yes,” he said (that is, ${w('Luz')}); 1:17 it. . .)</para>`
        expect(eng_bsb_typography(clean)).toEqual(clean)
    })
})
