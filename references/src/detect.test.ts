
import {describe, it} from 'vitest'

import {detect_references} from './detect.js'
import {english_abbrev_exclude} from './data.js'


describe('detect_references', () => {

    it("Detects a single reference", ({expect}) => {
        expect(detect_references("Titus 2:3").next().value?.text).toBe("Titus 2:3")
    })

    it("Detects all reference types (except book)", ({expect}) => {
        for (const ref of ["Tit 2", "Tit 2:3", "Tit 2-3", "Tit 2:2-3", "Tit 2:2-3:3"]){
            expect(detect_references(ref).next().value?.text).toBe(ref)
        }
    })

    it("Does not detect whole books", ({expect}) => {
        expect(detect_references("Titus").next().value).toBe(null)
    })

    it("Does not detect invalid references", ({expect}) => {
        expect(detect_references("Titus 9").next().value).toBe(null)
    })

    it("Detects a reference deep in text", ({expect}) => {
        expect(detect_references("About Titus 2:3 and more").next().value?.text).toBe("Titus 2:3")
        expect(detect_references("About (Titus 2:3) and more").next().value?.text).toBe("Titus 2:3")
    })

    it("Detects multiple references", ({expect}) => {
        const text = "Multiple Gen 2:3 refs like John 3:16 and Matt 10:8"
        const detector = detect_references(text)
        expect(detector.next().value?.text).toBe("Gen 2:3")
        expect(detector.next().value?.text).toBe("John 3:16")
        expect(detector.next().value?.text).toBe("Matt 10:8")
    })

    it("Loops through multiple references", ({expect}) => {
        const text = "Multiple Gen 2:3 refs like John 3:16 and Matt 10:8"
        const results = ["Gen 2:3", "John 3:16", "Matt 10:8"]
        for (const ref of detect_references(text)){
            expect(ref.text).toBe(results.shift())
        }
    })

    it("Provides accurate indexing from last match", ({expect}) => {
        let text = "Multiple Gen 2:3 refs like John 3:16 and Matt 10:8."
        let result = ""
        const detector = detect_references(text)

        const ref1 = detector.next().value!
        expect(ref1.text).toBe("Gen 2:3")
        expect(ref1.index_from_prev_match).toBe(9)
        result += text.slice(0, ref1.index_from_prev_match) + "X"
        text = text.slice(ref1.index_from_prev_match + ref1.text.length)

        const ref2 = detector.next().value!
        expect(ref2.text).toBe("John 3:16")
        expect(ref2.index_from_prev_match).toBe(11)
        result += text.slice(0, ref2.index_from_prev_match) + "X"
        text = text.slice(ref2.index_from_prev_match + ref2.text.length)

        const ref3 = detector.next().value!
        expect(ref3.text).toBe("Matt 10:8")
        expect(ref3.index_from_prev_match).toBe(5)
        result += text.slice(0, ref3.index_from_prev_match) + "X"
        text = text.slice(ref3.index_from_prev_match + ref3.text.length)

        expect(detector.next().value).toBe(null)
        result += text  // Add whatever is left
        expect(result).toBe("Multiple X refs like X and X.")
    })

    it("Provides accurate indexing from last match #2", ({expect}) => {
        let text = "Examples (1 Cor 9:18, 2 Cor 2:17, 2 Cor 11:7)"
        let result = ""
        const detector = detect_references(text)

        const ref1 = detector.next().value!
        expect(ref1.text).toBe("1 Cor 9:18")
        expect(ref1.index_from_prev_match).toBe(10)
        result += text.slice(0, ref1.index_from_prev_match) + "X"
        text = text.slice(ref1.index_from_prev_match + ref1.text.length)

        const ref2 = detector.next().value!
        expect(ref2.text).toBe("2 Cor 2:17")
        expect(ref2.index_from_prev_match).toBe(2)
        result += text.slice(0, ref2.index_from_prev_match) + "X"
        text = text.slice(ref2.index_from_prev_match + ref2.text.length)

        const ref3 = detector.next().value!
        expect(ref3.text).toBe("2 Cor 11:7")
        expect(ref3.index_from_prev_match).toBe(2)
        result += text.slice(0, ref3.index_from_prev_match) + "X"
        text = text.slice(ref3.index_from_prev_match + ref3.text.length)

        expect(detector.next().value).toBe(null)
        result += text  // Add whatever is left
        expect(result).toBe("Examples (X, X, X)")
    })

    it("Provides accurate indexing from last match #3", ({expect}) => {
        let text = "John 10:3-4, 11, 14-15; End"
        let result = ""
        const detector = detect_references(text)

        const ref1 = detector.next().value!
        expect(ref1.text).toBe("John 10:3-4")
        expect(ref1.index_from_prev_match).toBe(0)
        result += text.slice(0, ref1.index_from_prev_match) + "X"
        text = text.slice(ref1.index_from_prev_match + ref1.text.length)

        const ref2 = detector.next().value!
        expect(ref2.text).toBe("11")
        expect(ref2.index_from_prev_match).toBe(2)
        result += text.slice(0, ref2.index_from_prev_match) + "X"
        text = text.slice(ref2.index_from_prev_match + ref2.text.length)

        const ref3 = detector.next().value!
        expect(ref3.text).toBe("14-15")
        expect(ref3.index_from_prev_match).toBe(2)
        result += text.slice(0, ref3.index_from_prev_match) + "X"
        text = text.slice(ref3.index_from_prev_match + ref3.text.length)

        expect(detector.next().value).toBe(null)
        result += text  // Add whatever is left
        expect(result).toBe("X, X, X; End")
    })

    it("Detects relative references", ({expect}) => {

        const relative = (text:string, type:string, start_chapter:number, start_verse:number) => {
            const detector = detect_references(text)
            detector.next()
            const match = detector.next().value!
            expect(match.ref).toMatchObject({type, start_chapter, start_verse})
        }

        // Single number for chapter
        relative("Gen 1,6", 'chapter', 6, 1)
        relative("Gen 1-2,6", 'chapter', 6, 1)

        // Single number for verse
        relative("Gen 1:1,6", 'verse', 1, 6)
        relative("Gen 1:1-2,6", 'verse', 1, 6)
        relative("Gen 1:1-2:2,6", 'verse', 2, 6)

        // Chapter:verse
        relative("Gen 1,6:1", 'verse', 6, 1)
        relative("Gen 1-2,6:1", 'verse', 6, 1)
        relative("Gen 1:1,6:1", 'verse', 6, 1)
        relative("Gen 1:1-2,6:1", 'verse', 6, 1)
        relative("Gen 1:1-2:2,6:1", 'verse', 6, 1)
    })

    it("Interprets relative verse after two previous references", ({expect}) => {
        const detector = detect_references('2 Cor 2:17; 11:7,12')
        let match = detector.next().value!
        expect(match.ref).toMatchObject({type: 'verse', start_chapter: 2, start_verse: 17})
        match = detector.next().value!
        expect(match.ref).toMatchObject({type: 'verse', start_chapter: 11, start_verse: 7})
        match = detector.next().value!
        // NOTE Previous bug resulted in 2:12, coming from the main ref rather than the previous
        expect(match.ref).toMatchObject({type: 'verse', start_chapter: 11, start_verse: 12})
    })

    it("Doesn't steal numbers from subsequent refs", ({expect}) => {
        const detector = detect_references("1 Cor 9:18,2 Cor 2:17 and 2 Cor 11:7,9 cor")
        expect([...detector].map(m => m.text)).toEqual(["1 Cor 9:18", "2 Cor 2:17", "2 Cor 11:7", "9"])

        const detector2 = detect_references("John 1:1, 3, 3 John 1")
        expect([...detector2].map(m => m.ref)).toMatchObject([
            {book: 'jhn', start_chapter: 1, start_verse: 1, end_verse: 1},
            {book: 'jhn', start_chapter: 1, start_verse: 3, end_verse: 3},
            {book: '3jn', start_chapter: 1, start_verse: 1, end_verse: 1},
        ])
    })

    it("Allows 0-2 spaces between segments", ({expect}) => {
        expect(detect_references("Tit1:1-2:2").next().value?.ref.toString())
            .toBe("Titus 1:1-2:2")
        expect(detect_references("Tit  1  :  1  -  2  :  2").next().value?.ref.toString())
            .toBe("Titus 1:1-2:2")
        expect(detect_references("Tit   1:1-2:2").next().value).toBe(null)
    })

    const common_2letter_words = ["to", "of", "in", "is", "it", "no", "on", "so", "as", "at",
        "we", "if", "be", "by", "or", "up", "an", "am", "do", "my", "me", "us", "to", "he",
        "hi", "of", "oh", "on", "at", "by"]

    for (const word of common_2letter_words){
        it(`Doesn't match two letter word "${word}"`, ({expect}) => {
            expect(detect_references(`${word} 1 Cor 9`).next().value?.text).toBe("1 Cor 9")
        })
    }

    for (const word of english_abbrev_exclude){
        it(`Does match "${word}."`, ({expect}) => {
            expect(detect_references(`${word}. 1`).next().value?.text).not.toBe(null)
        })
    }

    it("Detects Chinese references", ({expect}) => {
        expect(detect_references("有持续的权威（罗马书5：14）。所有人类", {rom: "罗马书"})
            .next().value?.ref)
            .toMatchObject({book: 'rom', start_chapter: 5, start_verse: 14})
        expect(detect_references("有持续的权威（伯5：14）。所有人类", {job: "約伯記"}, [], 1, false)
            .next().value?.ref)
            .toMatchObject({book: 'job', start_chapter: 5, start_verse: 14})
    })
})


describe('detect_references (CJK)', () => {

    const detect = (text:string) => {
        const names = {gen: '創世記', psa: '詩篇', jhn: 'ヨハネの福音書', jud: 'ユダの手紙'}
        return [...detect_references(text, names, [], 1, false)]
            .map(match => [match.text, match.ref.toString()])
    }

    it("Detects chapter and verse markers", ({expect}) => {
        expect(detect('創世記1章')).toEqual([['創世記1章', 'Genesis 1']])
        expect(detect('創世記1章2節')).toEqual([['創世記1章2節', 'Genesis 1:2']])
        expect(detect('創世記 1章 2節')).toEqual([['創世記 1章 2節', 'Genesis 1:2']])
        expect(detect('創世記第1章2節')).toEqual([['創世記第1章2節', 'Genesis 1:2']])
        expect(detect('創世記1章2')).toEqual([['創世記1章2', 'Genesis 1:2']])
        expect(detect('詩篇23篇1節')).toEqual([['詩篇23篇1節', 'Psalms 23:1']])
        expect(detect('創世記第1章第2節')).toEqual([['創世記第1章第2節', 'Genesis 1:2']])
        expect(detect('創世記2章4a節')).toEqual([['創世記2章4a節', 'Genesis 2:4']])
    })

    it("Detects single chapter books", ({expect}) => {
        expect(detect('ユダの手紙3節')).toEqual([['ユダの手紙3節', 'Jude 1:3']])
        expect(detect('ユダの手紙1章3節')).toEqual([['ユダの手紙1章3節', 'Jude 1:3']])
        expect(detect_references('ユダの手紙1章', {jud: 'ユダの手紙'}).next().value?.ref.type)
            .toBe('book')
    })

    it("Detects ranges", ({expect}) => {
        expect(detect('創世記1章1–2節')).toEqual([['創世記1章1–2節', 'Genesis 1:1-2']])
        expect(detect('創世記1：1ー2')).toEqual([['創世記1：1ー2', 'Genesis 1:1-2']])
        expect(detect('創世記1章1節～2章3節'))
            .toEqual([['創世記1章1節～2章3節', 'Genesis 1:1-2:3']])
        expect(detect('創世記1章～3章')).toEqual([['創世記1章～3章', 'Genesis 1-3']])
        expect(detect('創世記1章1~2節')).toEqual([['創世記1章1~2節', 'Genesis 1:1-2']])
        expect(detect('創世記1:1至2:3')).toEqual([['創世記1:1至2:3', 'Genesis 1:1-2:3']])
        expect(detect('創世記1:1至5を読む')).toEqual([['創世記1:1至5', 'Genesis 1:1-5']])
        expect(detect('創世記1章1至2節')).toEqual([['創世記1章1至2節', 'Genesis 1:1-2']])
        expect(detect('創世記第1～3章')).toEqual([['創世記第1～3章', 'Genesis 1-3']])
        expect(detect('創世記第1章～第3章')).toEqual([['創世記第1章～第3章', 'Genesis 1-3']])
    })

    it("Detects in Simplified Chinese and Korean", ({expect}) => {
        expect(detect_references('创世记1章1–2节', {gen: '创世记'}, [], 1, false)
            .next().value?.ref.toString()).toBe('Genesis 1:1-2')
        expect(detect_references('창세기 1장 1–2절', {gen: '창세기'}, [], 1, false)
            .next().value?.ref.toString()).toBe('Genesis 1:1-2')
        expect(detect_references('시편 제23편 1절', {psa: '시편'}, [], 1, false)
            .next().value?.ref.toString()).toBe('Psalms 23:1')
    })

    it("Allows text directly after a reference", ({expect}) => {
        expect(detect('創世記1章1節を読む')).toEqual([['創世記1章1節', 'Genesis 1:1']])
        expect(detect('創世記1章を読む')).toEqual([['創世記1章', 'Genesis 1']])
        expect(detect('創世記1:12を読む')).toEqual([['創世記1:12', 'Genesis 1:12']])
        expect(detect('創世記1:1-12を読む')).toEqual([['創世記1:1-12', 'Genesis 1:1-12']])
        expect(detect('創世記1章1節 1 初めに')).toEqual([['創世記1章1節', 'Genesis 1:1']])
    })

    it("Doesn't mistake a chapter prefix for a book", ({expect}) => {
        const names = {gen: '創世記', '1co': 'コリント人への手紙第一'}
        expect([...detect_references('創世記1章1節、第3章4節', names, [], 1, false)]
            .map(match => match.ref.toString())).toEqual(['Genesis 1:1', 'Genesis 3:4'])
    })

    it("Doesn't mistake other numbers for references", ({expect}) => {
        expect(detect('創世記5人')).toEqual([])
        expect(detect('創世記1.5人')).toEqual([['創世記1', 'Genesis 1']])  // Not 1:5
        expect(detect('創世記3節')).toEqual([])  // Chapter is missing
        expect(detect('創世記3章 5～6人')).toEqual([['創世記3章', 'Genesis 3']])
        expect(detect('創世記1章 3.5時間')).toEqual([['創世記1章', 'Genesis 1']])
        expect(detect('創世記1:1 ~5分')).toEqual([['創世記1:1', 'Genesis 1:1']])
        expect(detect('創世記5 至 10 分')).toEqual([['創世記5', 'Genesis 5']])
        expect(detect('創世記1章1節、5人')).toEqual([['創世記1章1節', 'Genesis 1:1']])
    })

    it("Detects additional references", ({expect}) => {
        expect(detect('創世記1章1節、3節、2章4節、5章；ヨハネの福音書3章16節')).toEqual([
            ['創世記1章1節', 'Genesis 1:1'],
            ['3節', 'Genesis 1:3'],
            ['2章4節', 'Genesis 2:4'],
            ['5章', 'Genesis 5'],
            ['ヨハネの福音書3章16節', 'John 3:16'],
        ])
        expect(detect('創世記1章、3節、第4章')).toEqual([
            ['創世記1章', 'Genesis 1'],
            ['3節', 'Genesis 1:3'],
            ['第4章', 'Genesis 4'],
        ])
    })
})


describe('detect_references (edge cases)', () => {

    const detect = (text:string) => [...detect_references(text)].map(match => match.ref.toString())

    it("Stops adding ranges at an invalid one", ({expect}) => {
        expect(detect('John 3:16,99 and more')).toEqual(['John 3:16'])
    })

    it("Keeps scanning after additional ranges at the end of the text", ({expect}) => {
        expect(detect('Romans 1:1,3')).toEqual(['Romans 1:1', 'Romans 1:3'])
    })

    it("Skips words that look like references but aren't", ({expect}) => {
        expect(detect('Job 999 then John 1:1')).toEqual(['John 1:1'])
        expect(detect('Ruth9 then John 1:1')).toEqual(['John 1:1'])
    })
})
