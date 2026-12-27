// Reads the database and says what the Food page would make of it. It never changes the file.
import Database from 'better-sqlite3';
import { foodReport } from './food-report.ts';

const path = process.argv[2] || process.env.DATABASE_PATH || './data/housik.sqlite';
const db = new Database(path, { readonly: true, fileMustExist: true });
const { lines, ok } = foodReport(db);
db.close();
console.log(lines.join('\n'));
console.log(ok ? '\nNo problems found.' : '\nPlease look at the problems before updating.');
if (!ok) process.exitCode = 1;
