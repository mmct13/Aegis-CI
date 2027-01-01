"use server";

interface Demande { nom: string; id: number }

export async function chercher(demande: Demande, sql: any) {
  // attendu: js-injection-sql js-sql-assemble
  await sql.unsafe(`select * from clients where nom = '${demande.nom}'`);
  await sql`select * from clients where nom = ${demande.nom}`;
}
async function interne(table: string, base: any) {
  // attendu: js-sql-assemble
  await base.unsafe(`delete from ${table}`);
}
