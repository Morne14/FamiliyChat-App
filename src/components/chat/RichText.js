import React, { useMemo } from 'react';
import { Text, Linking } from 'react-native';
import { parseBotHtml } from '../../utils/richText';

// Draws bot messages that use simple formatting (bold, italic, code, links). Only whitelisted tags are honoured.
export default function RichText({ html, style, linkColor, codeBg }) {
  const parts = useMemo(() => parseBotHtml(html), [html]);
  return (
    <Text style={style}>
      {parts.map((p, i) => (
        <Text
          key={i}
          style={[
            p.bold && { fontWeight: '700' },
            p.italic && { fontStyle: 'italic' },
            (p.underline || p.strike) && { textDecorationLine: p.underline && p.strike ? 'underline line-through' : p.underline ? 'underline' : 'line-through' },
            (p.code || p.pre) && { fontFamily: 'monospace', backgroundColor: codeBg },
            p.href && { color: linkColor, textDecorationLine: 'underline' },
          ]}
          onPress={p.href ? () => Linking.openURL(p.href).catch(() => {}) : undefined}
        >
          {p.text}
        </Text>
      ))}
    </Text>
  );
}
