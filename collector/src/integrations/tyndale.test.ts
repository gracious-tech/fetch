
import {existsSync, readFileSync} from 'node:fs'

import {afterEach, describe, it, vi} from 'vitest'

import {
    TyndaleBibleReference, clean_note, extract_reference, study_notes_to_json, download_notes,
    sources_to_dist,
} from './tyndale'
import {make_zip, stub_fetch, use_temp_cwd, write_files} from '../parts/test_utils.js'


/* eslint-disable no-irregular-whitespace*/
const test_xml = `
<items release="1.25">

<item name="ICor.1.10-15.58" typename="StudyNote" product="TyndaleOpenStudyNotes">
<refs>1Cor.1.10</refs>
<body>
<p class="sn-text"><span class="sn-ref"><a href="?bref=1Cor.1.10-15.58">1:10-15:58</a></span> The body of the letter is devoted to Paul’s advice on specific problems and questions that had arisen in the Corinthian church.</p>
</body>
</item>

<item name="Gen.2.8-14" typename="StudyNote" product="TyndaleOpenStudyNotes">
<refs>Gen.2.8-14</refs>
<body>
<p class="sn-text"><span class="sn-ref"><a href="?bref=Gen.2.8-14">2:8-14</a></span> Analogous to the sacred time marked out on the seventh day of creation (<a href="?bref=Gen.2.2-3">2:2-3</a>), the sacred space of the <span class="sn-excerpt">garden in Eden</span> was separate from the surrounding world. It functioned as a garden-temple or sanctuary because the Lord manifested his presence there in a special way.</p>
</body>
</item>

<item name="Gen.1.3-13" typename="StudyNote" product="TyndaleOpenStudyNotes">
<refs>Gen.1.3-13</refs>
<body>
<p class="sn-text"><span class="sn-ref"><a href="?bref=Gen.1.3-13">1:3-13</a></span> In the first three days, God formed the chaos into a habitable world.</p>
</body>
</item>

<item name="Matt.17.9" typename="StudyNote" product="TyndaleOpenStudyNotes">
<refs>Matt.17.9</refs>
<body>
<p class="sn-text"><span class="sn-ref"><a href="?bref=Matt.17.9">17:9</a></span> Jesus could not be fully understood until all of his work was accomplished, particularly his death and resurrection.</p>
</body>
</item>

<item name="Matt.17.10" typename="StudyNote" product="TyndaleOpenStudyNotes">
<refs>Matt.17.10</refs>
<body>
<p class="sn-text"><span class="sn-ref"><a href="?bref=Matt.17.10">17:10</a></span> Same chapter, different verse.</p>
</body>
</item>

<item name="Matt.12.24" typename="StudyNote" product="TyndaleOpenStudyNotes">
<refs>Matt.12.24</refs>
<body>
<p class="sn-text"><span class="sn-ref"><a href="?bref=Matt.12.24">12:24</a></span> <span class="sn-excerpt">Satan:</span> Greek <span class="ital">Beelzeboul;</span> see <a href="?item=Matt.10.25_StudyNote_Filament">study note on 10:25</a>.</p>
</body>
</item>

<item name="IIThes.1.10" typename="StudyNote" product="TyndaleOpenStudyNotes">
<refs>2Thes.1.10</refs>
<body>
<p class="sn-text"><span class="sn-ref"><a href="?bref=2Thes.1.10">1:10</a></span> <span class="sn-excerpt">that day:</span> The day of the Lord (<a href="?bref=2Thes.2.2">2:2</a>; <a href="?bref=1Thes.5.2-4">1 Thes 5:2-4</a>; see “<a href="?item=TheDayOfTheLord_ThemeNote_Filament">The Day of the Lord</a>” Theme Note).</p>
</body>
</item>

</items>
`
/* eslint-enable no-irregular-whitespace*/


describe('study_notes_to_json', () => {

    const notes = study_notes_to_json(test_xml, 'eng_tyndale')

    it("Parses singe verse ref", ({expect}) => {
        expect(JSON.stringify(notes['mat']!.verses)).not.toBe('{}')
        expect(notes['mat']!.ranges).toHaveLength(0)
        expect(notes['mat']!.verses[17]![9]).toBeDefined()
        expect(notes['mat']!.verses[17]![9]).toContain('Jesus could not be fully understood')
    })

    it("Parses multi-verse ref (no pun intended)", ({expect}) => {
        expect(JSON.stringify(notes['gen']!.verses)).toBe('{}')
        expect(notes['gen']!.ranges).toHaveLength(2)
        expect(notes['gen']!.ranges.find(note => {
            return note.start_chapter === 1 && note.start_verse === 3 && note.end_chapter === 1 && note.end_verse === 13
        })).toBeDefined()
        expect(notes['gen']!.ranges.find(note => {
            return note.start_chapter === 2 && note.start_verse === 8 && note.end_chapter === 2 && note.end_verse === 14
        })).toBeDefined()
    })

    it("Parses multi-chapter ref", ({expect}) => {
        expect(JSON.stringify(notes['1co']!.verses)).toBe('{}')
        expect(notes['1co']!.ranges).toHaveLength(1)
        expect(notes['1co']!.ranges.find(note => {
            return note.start_chapter === 1 && note.start_verse === 10
                && note.end_chapter === 15 && note.end_verse === 58
        })).toBeDefined()
    })

    it('should sort the ranges by start_chapter and start_verse', ({expect}) => {
        expect(notes['gen']!.ranges).toHaveLength(2)
        expect(notes['gen']!.ranges[0]!.start_chapter).toEqual(1)
        expect(notes['gen']!.ranges[0]!.start_verse).toEqual(3)
        expect(notes['gen']!.ranges[1]!.start_chapter).toEqual(2)
        expect(notes['gen']!.ranges[1]!.start_verse).toEqual(8)
    })

    it("Should store multiple notes per chapter", ({expect}) => {
        expect(Object.keys(notes['mat']!.verses[17]!)).toHaveLength(2)
    })

    it("Should not include books with no notes", ({expect}) => {
        expect(notes['rev']).not.toBeDefined()
    })

    it("Contents should be trimmed", ({expect}) => {
        expect(notes['mat']!.verses[17]![9]).toMatch(/^[^ \n].*[^ \n]$/)
    })

    it("Contents shouldn't start with a container or verse ref", ({expect}) => {
        expect(notes['mat']!.verses[17]![9]).toMatch(/^Jesus/)
    })

    it("Some elements should be converted to standard HTML", ({expect}) => {
        expect(notes['mat']!.verses[12]![24]).toContain('<em>Beelzeboul;</em>')
    })

    it("Links to outside resources should be stripped", ({expect}) => {
        expect(notes['2th']!.verses[1]![10])
            .not.toContain('href="?item=TheDayOfTheLord_ThemeNote_Filament"')
    })

    it("Links to other verses should be spans with data-ref attribute", ({expect}) => {
        expect(notes['2th']!.verses[1]![10])
            .toContain('<span data-ref="2th,2,2">2:2</span>')
    })

    it("Links to multi-verse passages should include end chapter & verse", ({expect}) => {
        expect(notes['2th']!.verses[1]![10])
            .toContain('<span data-ref="1th,5,2,5,4">1 Thes 5:2-4</span>')
    })

    it("Skips items without a valid reference and reports nonexistent verses", ({expect}) => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const result = study_notes_to_json(`<items>
            <item><body><p>No name</p></body></item>
            <item name="Xyz.1.1"><body><p>Unknown book</p></body></item>
            <item name="Gen.99.1"><body><p>No such chapter</p></body></item>
            <item name="Gen.1.1"></item>
        </items>`, 'test')
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('Skipped 1 Tyndale note'))
        expect(result).toEqual({gen: {notes_id: 'test', book: 'gen', ranges: [],
            verses: {1: {1: ''}}}})
        warn.mockRestore()
    })

    it("Keeps psalm superscription notes as verse 0", ({expect}) => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const result = study_notes_to_json(`<items>
            <item name="Ps.51.title"><body><p>Nathan</p></body></item>
            <item name="Ps.151.title"><body><p>No such psalm</p></body></item>
        </items>`, 'test')
        expect(result['psa']!.verses).toEqual({51: {0: 'Nathan'}})
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('Skipped 1 Tyndale note'))
        warn.mockRestore()
    })

    it("Drops skipped notes and warns about other multi-paragraph notes", ({expect}) => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        const result = study_notes_to_json(`<items>
            <item name="Rom.2.6-11"><body><p>Chiasm:</p><p class="sn-list-1">A</p></body></item>
            <item name="Rom.1.1"><body><p>First</p><p>Second</p></body></item>
        </items>`, 'test')
        expect(result['rom']!.ranges).toEqual([])
        expect(result['rom']!.verses).toEqual({1: {1: 'First'}})
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('Rom.1.1 has 2 paragraphs'))
        expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('no longer applies'))

        // A skip that never matches is reported (e.g. fixed or removed upstream)
        warn.mockClear()
        study_notes_to_json('<items></items>', 'test')
        expect(warn).toHaveBeenCalledWith('Tyndale skip no longer applies: Rom.2.6-11')
        warn.mockRestore()
    })

    it("Sorts ranges in the same chapter by verse", ({expect}) => {
        const result = study_notes_to_json(`<items>
            <item name="Gen.1.5-6"><body><p>B</p></body></item>
            <item name="Gen.1.1-2"><body><p>A</p></body></item>
        </items>`, 'test')
        expect(result['gen']!.ranges.map(r => r.contents)).toEqual(['A', 'B'])
    })

})


describe('download_notes', () => {

    use_temp_cwd()
    afterEach(() => {
        vi.unstubAllGlobals()
    })

    const url = 'https://tyndaleopenresources.com/wp-content/themes/tyndale-openresources/files/'
        + 'tyndale_open-studynotes.zip'
    const meta_path = 'sources/notes/tyndale/eng_tyndale/meta.json'

    // Serve a zip containing the given study notes XML
    function serve(xml:string){
        stub_fetch({[url]: make_zip({'Tyndale Open Study Notes/StudyNotes.xml': xml})})
    }

    it("Extracts the notes and creates meta with the release as revision", async ({expect}) => {
        serve(test_xml)
        await download_notes()
        expect(readFileSync('sources/notes/tyndale/eng_tyndale/StudyNotes.xml', 'utf8'))
            .toBe(test_xml)
        const meta = JSON.parse(readFileSync(meta_path, 'utf8')) as Record<string, unknown>
        expect(meta['source']).toMatchObject({service: 'manual', revision: 1.25, url})
    })

    it("Keeps existing meta", async ({expect}) => {
        write_files({[meta_path]: 'existing'})
        serve('<items release="bad">')
        await download_notes()
        expect(readFileSync(meta_path, 'utf8')).toBe('existing')
    })

    it("Throws if the release number can't be read", async ({expect}) => {
        serve('<items>')
        await expect(download_notes()).rejects.toThrow('Could not read release number')
        expect(existsSync(meta_path)).toBe(false)
    })

})


describe('sources_to_dist', () => {

    use_temp_cwd()

    it("Applies source fixes and warns about those that no longer match", ({expect}) => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
        write_files({'sources/notes/tyndale/other_id/StudyNotes.xml': `<items>
            <item name="IISam.22.34"><body><p><span class="sn-excerpt">deer</span>during</p>
            </body></item></items>`})
        const result = sources_to_dist('other_id')
        expect(result['2sa']!.verses[22]![34])
            .toBe('<span class="fbn-excerpt">deer</span> during')
        // Notes are labelled with the given id
        expect(result['2sa']!.notes_id).toBe('other_id')
        const fix_warnings = warn.mock.calls
            .filter(([msg]) => String(msg).startsWith('Tyndale source fix no longer applies'))
        expect(fix_warnings).toHaveLength(2)
        warn.mockRestore()
    })

})


describe('extract_reference', () => {

    it('should return a single verse correctly', ({expect})  => {
        const reference: TyndaleBibleReference|null = extract_reference('Matt.12.24')
        expect(reference).not.toBeNull()
        expect(reference!.book).toEqual('Matt')
        expect(reference!.usx).toEqual('mat')
        expect(reference!.start_chapter).toEqual(12)
        expect(reference!.start_verse).toEqual(24)
        expect(reference!.end_chapter).toEqual(12)
        expect(reference!.end_verse).toEqual(24)
        expect(reference!.is_range).toBe(false)
    })

    it('should return a few verses in the same chapter', ({expect}) => {
        const reference: TyndaleBibleReference|null = extract_reference('Gen.1.3-13')
        expect(reference).not.toBeNull()
        expect(reference!.book).toEqual('Gen')
        expect(reference!.usx).toEqual('gen')
        expect(reference!.start_chapter).toEqual(1)
        expect(reference!.start_verse).toEqual(3)
        expect(reference!.end_chapter).toEqual(1)
        expect(reference!.end_verse).toEqual(13)
        expect(reference!.is_range).toBe(true)
    })

    it('should handle multiple passages', ({expect}) => {
        const reference: TyndaleBibleReference|null = extract_reference('ICor.1.10-15.58')
        expect(reference).not.toBeNull()
        expect(reference!.book).toEqual('ICor')
        expect(reference!.usx).toEqual('1co')
        expect(reference!.start_chapter).toEqual(1)
        expect(reference!.start_verse).toEqual(10)
        expect(reference!.end_chapter).toEqual(15)
        expect(reference!.end_verse).toEqual(58)
        expect(reference!.is_range).toBe(true)
    })

    it('should fallback to checking the alternatives if usx is not found', ({expect}) => {
        const reference: TyndaleBibleReference|null = extract_reference('2Thes.3.14-15')
        expect(reference).not.toBeNull()
        expect(reference!.book).toEqual('IIThes')
        expect(reference!.usx).toEqual('2th')
        expect(reference!.start_chapter).toEqual(3)
        expect(reference!.start_verse).toEqual(14)
        expect(reference!.end_chapter).toEqual(3)
        expect(reference!.end_verse).toEqual(15)
        expect(reference!.is_range).toBe(true)
    })

    it("Returns null when the reference is incomplete", ({expect}) => {
        expect(extract_reference('Gen.1')).toBeNull()
        expect(extract_reference('')).toBeNull()
    })

    it("Falls back to empty/zero values for unknown or non-numeric parts", ({expect}) => {
        expect(extract_reference('Xyz.a.b-c.d')).toEqual({book: '', usx: '', start_chapter: 0,
            start_verse: 0, end_chapter: 0, end_verse: 0, is_range: false})
        expect(extract_reference('Gen.1.1-x')).toMatchObject({end_chapter: 1, end_verse: 0})
        expect(extract_reference('Gen.1.1-')).toMatchObject({end_chapter: 1, end_verse: 0})
    })

})


describe('clean_note', () => {
    // eslint-disable-next-line max-len
    const note = '<p class="sn-text"><span class="sn-ref"><a href="?bref=2Thes.1.10">1:10</a></span> <span class="sn-excerpt">that day:</span> The day of the Lord (<a href="?bref=2Thes.2.2">2:2</a>; <a href="?bref=1Thes.5.2-4">1 Thes 5:2-4</a>; see “<a href="?item=TheDayOfTheLord_ThemeNote_Filament">The Day of the Lord</a>” Theme Note).</p>'

    const cleaned = clean_note(note)

    it('should strip the wrapping element', ({expect}) => {
        expect(cleaned).not.toContain('<p class="sn-text">')
    })

    it('should strip a wrapping element that has extra attributes', ({expect}) => {
        expect(clean_note('<p class="sn-text" ts="sn-text -1v -5"> Light shines.</p>'))
            .toEqual('Light shines.')
    })

    it('should remove any references to the current verse', ({expect}) => {
        expect(cleaned)
            .not
            .toContain('<span class="sn-ref"><a href="?bref=2Thes.1.10">1:10</a></span>')
    })

    it('should trim the results', ({expect}) => {
        expect(cleaned).toMatch(/^[^ \n].*[^ \n]$/)
    })

    it('should prefix all classes with fbn-', ({expect}) => {
        const result = clean_note('<span class="greek">greek words</span>')
        expect(result).toEqual('<span class="fbn-greek">greek words</span>')
    })

    it('should transform non standard markup as HTML', ({expect}) => {
        let result = clean_note('<span class="ital">Beelzeboul;</span>')
        expect(result).toEqual('<em>Beelzeboul;</em>')
        result = clean_note('<span class="ital-bold">Peace</span>')
        expect(result).toEqual('<em><strong>Peace</strong></em>')
        result = clean_note('The <span class="bold">title</span> of')
        expect(result).toEqual('The <strong>title</strong> of')
        result = clean_note('On another note <span class="sup">look at this</span>')
        expect(result).toEqual('On another note <sup>look at this</sup>')
        result = clean_note('The Lord <span class="sc-ital">Jesus</span> is King')
        expect(result).toEqual('The Lord <em class="fbn-sc">Jesus</em> is King')
        result = clean_note('The Lord <span class="bold-sc">Jesus</span> is King')
        expect(result).toEqual('The Lord <strong class="fbn-sc">Jesus</strong> is King')
        result = clean_note('42 <span class="sub">Hitchhiker\'s</span> is the meaning of life')
        expect(result).toEqual('42 <sub>Hitchhiker\'s</sub> is the meaning of life')
        result = clean_note('The Lord <span class="divine-name-ital">Jesus</span> is King')
        expect(result).toEqual('The Lord <em class="fbn-yhwh">Jesus</em> is King')
        result = clean_note('The Lord <span class="sn-excerpt-divine-name">Jesus</span> is King')
        expect(result).toEqual('The Lord <span class="fbn-excerpt fbn-yhwh">Jesus</span> is King')
        result = clean_note('The year 2300 <span class="bold-era">AD</span> it')
        expect(result).toEqual('The year 2300 <strong class="fbn-era">AD</strong> it')
        result = clean_note('<span class="sn-hebrew-chars">א</span>')
        expect(result).toEqual('<span class="fbn-hebrew">א</span>')
        result = clean_note('<span class="sn-ref-sc">title</span> This psalm was originally')
        expect(result).toEqual('<span class="fbn-sc">title</span> This psalm was originally')
        result = clean_note('<span class="sn-sc">title</span> This psalm was originally')
        expect(result).toEqual('<span class="fbn-sc">title</span> This psalm was originally')
        result = clean_note('<span class="sn-list-1">Reasons to be a geek</span>')
        expect(result).toEqual('<span class="fbn-list-1">Reasons to be a geek</span>')
        result = clean_note('<span class="sn-list-2">Collections</span>')
        expect(result).toEqual('<span class="fbn-list-2">Collections</span>')
        result = clean_note('<span class="sn-list-3">Movies</span>')
        expect(result).toEqual('<span class="fbn-list-3">Movies</span>')
        result = clean_note('In <span class="sn-excerpt">the beginning God</span> created')
        expect(result).toEqual('In <span class="fbn-excerpt">the beginning God</span> created')
        result = clean_note('lots were called <span class="sn-excerpt-roman">purim</span>')
        expect(result).toEqual('lots were called <span class="fbn-excerpt fbn-roman">purim</span>')
        result = clean_note('<span class="sn-excerpt-sc">Mene, Mene, Tekel,</span> and')
        expect(result).toEqual('<span class="fbn-excerpt fbn-sc">Mene, Mene, Tekel,</span> and')
    })

    it('should convert scripture links to data tags with correct format', ({expect}) => {
        let result = clean_note('and righteousness (cp. <a href="?bref=Dan.4.27">4:27</a>.)')
        expect(result).toEqual('and righteousness (cp. <span data-ref="dan,4,27">4:27</span>.)')
        result = clean_note('Another <a href="?bref=Dan.5.22-24">5:22-24</a> here.')
        expect(result).toEqual('Another <span data-ref="dan,5,22,5,24">5:22-24</span> here.')
        // make sure we are using usx
        result = clean_note('Check out <a href="?bref=Ezra.7.12">Ezra 7:12</a>.')
        expect(result).toEqual('Check out <span data-ref="ezr,7,12">Ezra 7:12</span>.')
    })

    it('should remove any additional links', ({expect}) => {
        let result = clean_note('(see <a href="?item=Dan.5.31_StudyNote">study note on 5:31</a>)')
        expect(result).toEqual('(see study note on 5:31)')
        // Make sure bref stay intact
        result = clean_note(`<a href="?item=Dan.5.31_StudyNote">study note on 5:31</a> and <a href="?bref=Dan.4.27">4:27</a>.`)
        expect(result).toEqual('study note on 5:31 and <span data-ref="dan,4,27">4:27</span>.')
    })

    it('should drop scripture links that are not full references', ({expect}) => {
        expect(clean_note('See <a href="?bref=Dan.4">Dan 4</a>.')).toEqual('See .')
    })

})
