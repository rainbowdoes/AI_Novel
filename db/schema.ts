import { sqliteTable, integer, text, primaryKey } from "drizzle-orm/sqlite-core";
export const books = sqliteTable("books",{
 owner:text().notNull(), id:text().notNull(), rev:integer().notNull(), title:text().notNull(), genre:text().notNull(), total:integer().notNull(), updated:integer().notNull()
},t=>[primaryKey({columns:[t.owner,t.id]})]);
export const pages = sqliteTable("pages",{
 owner:text().notNull(), book:text().notNull(), part:integer().notNull(), data:text().notNull()
},t=>[primaryKey({columns:[t.owner,t.book,t.part]})]);

// Only additive, keyed by the authenticated, site-scoped user ID.
export const loreHeads=sqliteTable("lore_heads",{
 owner:text().notNull(),book:text().notNull(),loreRev:integer().notNull(),
 locked:integer().notNull(),digest:text().notNull()
},t=>[primaryKey({columns:[t.owner,t.book]})]);
export const loreEntries=sqliteTable("lore_entries",{
 owner:text().notNull(),book:text().notNull(),key:text().notNull(),scope:text().notNull(),
 kind:text().notNull(),name:text().notNull(),aliases:text().notNull(),fields:text().notNull()
},t=>[primaryKey({columns:[t.owner,t.book,t.key]})]);
export const loreOps=sqliteTable("lore_ops",{
 owner:text().notNull(),book:text().notNull(),requestId:text().notNull(),
 fingerprint:text().notNull(),receipt:text().notNull()
},t=>[primaryKey({columns:[t.owner,t.book,t.requestId]})]);

// The review queue is independent of books/pages until explicit approval.
export const batchQueue=sqliteTable("batch_queue",{
 owner:text().notNull(),book:text().notNull(),chapterNo:integer().notNull(),
 status:text().notNull(),revision:integer().notNull(),baseNo:integer().notNull(),baseId:text().notNull(),
 title:text().notNull(),body:text().notNull(),notes:text().notNull(),snapshot:text().notNull(),
 snapshotQuote:text().notNull(),hooks:text().notNull(),audit:text().notNull(),
 words:integer().notNull(),updated:integer().notNull(),chapterId:text(),
 summary:text().notNull().default("")
},t=>[primaryKey({columns:[t.owner,t.book,t.chapterNo]})]);
export const batchHeads=sqliteTable("batch_heads",{
 owner:text().notNull(),book:text().notNull(),queueRev:integer().notNull()
},t=>[primaryKey({columns:[t.owner,t.book]})]);
export const batchOps=sqliteTable("batch_ops",{
 owner:text().notNull(),book:text().notNull(),requestId:text().notNull(),fingerprint:text().notNull(),receipt:text().notNull()
},t=>[primaryKey({columns:[t.owner,t.book,t.requestId]})]);

// Reading position and bookmarks change on every page turn. They live beside
// the book so turning a page never rewrites the whole archive or bumps rev.
export const readingState=sqliteTable("reading_state",{
 owner:text().notNull(),book:text().notNull(),pos:text().notNull(),read:integer().notNull(),
 marks:text().notNull(),updated:integer().notNull()
},t=>[primaryKey({columns:[t.owner,t.book]})]);
