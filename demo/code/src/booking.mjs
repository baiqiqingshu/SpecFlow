const bookings = []

export function overlaps(a, b) {
  return a.room === b.room && a.start < b.end && b.start < a.end
}

export function book(room, start, end, user) {
  if (!(start < end)) throw new Error('开始时间必须早于结束时间')
  const item = {room, start, end, user}
  const hit = bookings.find(b => overlaps(b, item))
  if (hit) return {ok: false, reason: '时段冲突', conflict: hit}
  bookings.push(item)
  return {ok: true, item}
}

export function list(room) {
  return bookings.filter(b => !room || b.room === room)
}

export function reset() {
  bookings.length = 0
}
