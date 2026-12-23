import test from 'node:test';
import assert from 'node:assert/strict';
import { pictureSrc, previewSrc } from './post-preview.ts';

test('Instagram posts and reels use the Instagram embed', () => {
  assert.equal(previewSrc('https://www.instagram.com/p/AbC_1-x/'), 'https://www.instagram.com/p/AbC_1-x/embed/');
  assert.equal(previewSrc('https://www.instagram.com/some.name/reel/XyZ/?igsh=1'), 'https://www.instagram.com/reel/XyZ/embed/');
});
test('Facebook reels use the video embed, other posts the post embed', () => {
  assert.match(previewSrc('https://www.facebook.com/reel/12/'), /plugins\/video\.php\?href=https%3A%2F%2Fwww\.facebook\.com%2Freel%2F12%2F/);
  assert.match(previewSrc('https://www.facebook.com/1/posts/2'), /plugins\/post\.php/);
});
test('any other address is refused', () => {
  for (const u of ['', 'javascript:alert(1)', 'https://www.facebook.com.evil.test/x', 'https://evil.test/https://www.instagram.com/p/a/']) assert.equal(previewSrc(u), null);
});
test('only pictures from Meta are shown', () => {
  assert.ok(pictureSrc('https://scontent.cdninstagram.com/v/a.jpg?oe=1'));
  assert.ok(pictureSrc('https://scontent-del1-1.xx.fbcdn.net/a.jpg'));
  for (const u of [null, '', 'http://scontent.cdninstagram.com/a', 'https://evil.test/a.jpg', 'https://cdninstagram.com.evil.test/a']) assert.equal(pictureSrc(u), null);
});
