declare module 'word-extractor/lib/buffer-reader' {
  export default class BufferReader { constructor(buffer: Buffer); }
}
declare module 'word-extractor/lib/word-ole-extractor' {
  export interface WordDocument { getBody(): string; }
  export default class WordOleExtractor {
    extract(reader: unknown): Promise<WordDocument>;
    extractWordDocument(document: unknown, buffer: Buffer): Promise<WordDocument>;
  }
}
