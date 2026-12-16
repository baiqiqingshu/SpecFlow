import {book, list} from './booking.mjs'

console.log('TC-001', book('海棠厅', '09:00', '10:00', 'a'))
console.log('TC-002', book('海棠厅', '09:30', '10:30', 'b'))
console.log('TC-003', book('海棠厅', '10:00', '11:00', 'b'))
console.log('当前预约', list('海棠厅'))
