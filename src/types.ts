export interface Session {
  id: string;
  name: string;
  apiId: string;
  apiHash: string;
  sessionString: string;
}

export interface SourceItem {
  label: string;
  lookup: string;
}

export function parseSources(text: string): SourceItem[] {
  const lines = text.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  return lines.map(line => {
    const parts = line.split('|');
    return {
      label: parts[0].trim(),
      lookup: (parts[1] || parts[0]).trim()
    };
  });
}
