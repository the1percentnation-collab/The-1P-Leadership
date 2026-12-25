#!/usr/bin/env node
// Seeds Mindset Foundations (slug: mindset-foundations), one of the four core self-paced courses:
// the course doc, and one module per file in ./mindset-content: Start
// Here (the baseline), the five foundations, and the 1% Challenge with its
// 28-day tracker.
//
// The rules it follows (never reprices or relaunches a course, keeps a
// lesson's published state, creates everything as drafts) are in
// lib/seed-core-course.js.
//
// Run with Admin credentials, from the scripts/ directory after `npm install`:
//   node seed-mindset.js
// See scripts/README.md for the two ways to authenticate.

const path = require('path');
const core = require('./lib/seed-core-course');

const SLUG = 'mindset-foundations';
const TITLE = 'Mindset Foundations';
const PRICE = 197;
const CONTENT_DIR = path.join(__dirname, 'mindset-content');

const loadLessons = () => core.loadLessons(CONTENT_DIR);
const main = () => core.seedCourse({ slug: SLUG, title: TITLE, price: PRICE, contentDir: CONTENT_DIR });

if (require.main === module) core.run(main);

module.exports = { SLUG, TITLE, PRICE, loadLessons };
