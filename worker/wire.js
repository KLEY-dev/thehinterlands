// The APK reads one allowlisted packet name and one JSON value per frame.
export const frame = (kind, data) => kind + '\n' + JSON.stringify(data);
export function sendFrame(p, message) {
  if (p.socket.readyState === undefined || p.socket.readyState === 1)
    p.socket.send(message);
}
