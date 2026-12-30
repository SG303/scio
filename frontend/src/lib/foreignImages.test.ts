import { expect, it } from 'vitest'
import { foreignImages } from './foreignImages'

it('finds pictures on other websites once, and no links or own pictures', () => {
  const notes = `![Moon](https://example.com/moon.png "The Moon") text ![](<https://example.org/a%20b.jpg>)
![again](https://example.com/moon.png)
![own](/api/lectures/1/images/abc.png) ![own](http://scio.test/api/lectures/1/images/abc.png)
[a link](https://example.com/page) ![broken](https://)`
  expect(foreignImages(notes, 'http://scio.test')).toEqual([
    'https://example.com/moon.png',
    'https://example.org/a%20b.jpg',
  ])
  expect(foreignImages('', 'http://scio.test')).toEqual([])
})
