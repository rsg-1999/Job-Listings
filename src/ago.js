// "3h ago" / "2d ago"; empty string when there's no usable date
export function ago(t, now = Date.now()) {
  if (!t) return ''; // new Date(null) is 1970
  const h = Math.round((now - new Date(t).getTime()) / 36e5);
  return isNaN(h) ? '' : h < 1 ? 'just now' : h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}
