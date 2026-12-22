import type { EntryInsight } from '@lifebook/shared';

export interface SampleEntry {
  /** Names the entry's id, so it must never change or repeat. */
  key: string;
  /** Written this many days before today. */
  daysAgo: number;
  title: string;
  paragraphs: string[];
  /** Written by hand in the shape analysis would give, so samples cost no AI budget. */
  insight: EntryInsight;
}

/** DEMO-3: nine days in the life of an invented person building a small app. */
export const SAMPLE_DIARY_NAME = 'Sample: building an app';

export const SAMPLE_ENTRIES: SampleEntry[] = [
  {
    key: 'idea',
    daysAgo: 9,
    title: 'The idea',
    paragraphs: [
      'Started the plant-care project today. The kitchen basil died again, and while I was throwing it out I thought: why does no app simply ask the plant’s size and the weather and then tell me when to water?',
      'Sketched three screens on the back of an envelope at Blue Door Café. Calling it Sprout for now. Excited, and a bit nervous about finding time after work.',
    ],
    insight: {
      summary:
        'Started a plant-care app called Sprout after the kitchen basil died, and sketched three screens at Blue Door Café.',
      events: [
        { time: null, description: 'Started the Sprout plant-care project' },
        { time: null, description: 'Sketched three screens at Blue Door Café' },
      ],
      mood: { score: 1, label: 'excited' },
      tags: ['sprout', 'ideas', 'side project'],
      entities: { people: [], places: ['Blue Door Café'], projects: ['Sprout'] },
      metrics: null,
    },
  },
  {
    key: 'first-screen',
    daysAgo: 7,
    title: 'First screen works',
    paragraphs: [
      'Got the first screen running on my phone. You add a plant, pick a pot size, and it shows the next watering day. It is ugly but it is real.',
      'Meera tested it over dinner and immediately asked for photos of each plant. She is right: nobody remembers which one is the pothos. Adding photos to the list for the weekend.',
    ],
    insight: {
      summary:
        'The first Sprout screen runs on a phone and shows the next watering day. Meera tested it at dinner and asked for plant photos.',
      events: [
        { time: null, description: 'Got the first screen running on a phone' },
        { time: 'dinner', description: 'Meera tested the app and asked for photos' },
      ],
      mood: { score: 2, label: 'proud' },
      tags: ['sprout', 'progress', 'feedback'],
      entities: { people: ['Meera'], places: [], projects: ['Sprout'] },
      metrics: null,
    },
  },
  {
    key: 'bad-day',
    daysAgo: 5,
    title: 'One of those days',
    paragraphs: [
      'Reminders fire twice on some phones and not at all on others. Spent four hours on it and went to bed with nothing fixed. Skipped my run as well, which never helps.',
      'I keep comparing Sprout with apps made by whole teams. Note to myself: write down what works before listing what does not.',
    ],
    insight: {
      summary:
        'Four hours on unreliable reminders ended without a fix, and the run was skipped. Frustrated by comparing Sprout with apps made by whole teams.',
      events: [
        { time: null, description: 'Spent four hours on reminders firing twice or not at all' },
        { time: null, description: 'Skipped the run' },
      ],
      mood: { score: -2, label: 'frustrated' },
      tags: ['sprout', 'bugs', 'self-doubt'],
      entities: { people: [], places: [], projects: ['Sprout'] },
      metrics: null,
    },
  },
  {
    key: 'fixed',
    daysAgo: 4,
    title: 'Found it',
    paragraphs: [
      'Went for a slow 5 km run by the lake before work, and the answer arrived somewhere around the third kilometre: the reminders were saved in local time and sent in UTC. Fixed it in twenty minutes.',
      'Lesson for the hundredth time: walk away from the screen earlier. Told Arjun about it at lunch and he laughed because he made the same mistake last year.',
    ],
    insight: {
      summary:
        'A 5 km run by the lake led to the cause of the reminder bug: local time saved, UTC sent. It was fixed in twenty minutes and shared with Arjun at lunch.',
      events: [
        { time: 'before work', description: 'Ran 5 km by the lake' },
        { time: null, description: 'Fixed the reminder timezone bug in twenty minutes' },
        { time: 'lunch', description: 'Told Arjun about the bug' },
      ],
      mood: { score: 2, label: 'relieved' },
      tags: ['sprout', 'bugs', 'running', 'lessons'],
      entities: { people: ['Arjun'], places: ['the lake'], projects: ['Sprout'] },
      metrics: null,
    },
  },
  {
    key: 'testers',
    daysAgo: 2,
    title: 'Five testers',
    paragraphs: [
      'Five friends are using Sprout now. Two of them opened it every day this week without me asking. The most common request is sharing plants with a flatmate, so that someone else can water them during a trip.',
      'Decided not to build accounts yet. A simple share link should be enough to learn whether people really want it.',
    ],
    insight: {
      summary:
        'Five friends are testing Sprout and two use it daily. Decided to try a simple share link for flatmates before building accounts.',
      events: [
        { time: null, description: 'Five friends started using Sprout' },
        { time: null, description: 'Decided on a share link instead of accounts' },
      ],
      mood: { score: 1, label: 'encouraged' },
      tags: ['sprout', 'testers', 'decisions'],
      entities: { people: [], places: [], projects: ['Sprout'] },
      metrics: null,
    },
  },
  {
    key: 'plan',
    daysAgo: 1,
    title: 'Plan for the next two weeks',
    paragraphs: [
      'Call with Meera about the launch. She will draw the icon, and I will finish photos and the share link. We want a public version by the end of the month, small enough that we can still answer every message ourselves.',
      'Bought a new basil plant to celebrate. If this one dies, the whole project loses its credibility.',
    ],
    insight: {
      summary:
        'Planned the launch with Meera: she draws the icon while photos and the share link get finished, for a public version by the end of the month. Bought a new basil plant.',
      events: [
        { time: null, description: 'Planned the launch on a call with Meera' },
        { time: null, description: 'Bought a new basil plant' },
      ],
      mood: { score: 1, label: 'hopeful' },
      tags: ['sprout', 'launch', 'planning'],
      entities: { people: ['Meera'], places: [], projects: ['Sprout'] },
      metrics: null,
    },
  },
];
