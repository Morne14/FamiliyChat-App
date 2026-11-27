import React from 'react';
import { useSignedUrl } from '../utils/media';

const COLORS = ['#FF6B6B', '#4ECDC4', '#45B7D1', '#96CEB4', '#E8A33D',
  '#DDA0DD', '#98D8C8', '#B86BE0', '#82E0AA', '#F1948A'];

const initials = (name = '') =>
  name.split(' ').slice(0, 2).map((w) => w[0] || '').join('').toUpperCase();

export default function Avatar({ uri, name = '', size = 46 }) {
  // Avatars live in a private bucket, so the stored value is signed at render time
  const signed = useSignedUrl(uri);
  const style = { width: size, height: size, fontSize: size * 0.38 };

  if (uri && signed) {
    return <img className="avatar" src={signed} alt={name} style={style} />;
  }
  const bg = COLORS[(name.charCodeAt(0) || 0) % COLORS.length];
  return <div className="avatar" style={{ ...style, background: bg }}>{initials(name)}</div>;
}
