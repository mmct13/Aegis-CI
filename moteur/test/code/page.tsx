export function Page({ html, titre }: { html: string; titre: string }) {
  return (
    <main>
      <h1>{titre}</h1>
      {/* attendu: js-html-react */}
      <div dangerouslySetInnerHTML={{ __html: html }} />
      <div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(html) }} />
    </main>
  );
}
