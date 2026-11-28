/**
 * Content for the built-in profiles. Shared by the Node seeder and the SQL
 * seed generator so both backends start with the same little community.
 */

export const CREATOR = {
  username: 'Saber',
  email: 'creator@example.com',
  // Override with TWENTY_CREATOR_PASSWORD; the documented default is for a
  // fresh install and should be changed after the first sign-in.
  password: process.env.TWENTY_CREATOR_PASSWORD || 'twenty-admin',
  displayName: 'Saber',
  bio: 'Creator of twenty. Building tiny, cozy worlds one pixel at a time.',
  avatar: '/seed/av-saber.svg',
};

export const DEMO_USERS = [
  {
    username: 'mira',
    displayName: 'Mira Vale',
    bio: 'Chasing warm light and soft hills. Film grain optional.',
    avatar: '/seed/av-mira.svg',
    posts: [
      { image: '/seed/post-sunset.svg', width: 96, height: 72, ago: 3, caption: 'Golden hour over the pixel hills. My favourite time of day.' },
      { image: '/seed/post-garden.svg', width: 96, height: 72, ago: 20, caption: 'The garden finally bloomed 🌼' },
    ],
  },
  {
    username: 'pete',
    displayName: 'Pete',
    bio: 'Retro games, rainy windows, and too much coffee.',
    avatar: '/seed/av-pete.svg',
    posts: [
      { image: '/seed/post-city.svg', width: 96, height: 72, ago: 5, caption: 'City lights from the rooftop.' },
      { image: '/seed/post-room.svg', width: 96, height: 72, ago: 30, caption: 'My little desk at 1am.' },
    ],
  },
  {
    username: 'luna',
    displayName: 'Luna',
    bio: 'Cat person. Night swimmer. Collects quiet places.',
    avatar: '/seed/av-luna.svg',
    posts: [
      { image: '/seed/post-ocean.svg', width: 96, height: 72, ago: 12, caption: 'Out on the water before the sun came up.' },
    ],
  },
  {
    username: 'kian',
    displayName: 'Kian',
    bio: 'دوستدار کویر، آسمان شب و پیکسل‌های کوچک.',
    avatar: '/seed/av-kian.svg',
    posts: [
      { image: '/seed/post-desert.svg', width: 96, height: 72, ago: 8, caption: 'سکوت کویر، بهترین صدا.' },
      { image: '/seed/post-mountain.svg', width: 96, height: 72, ago: 44, caption: 'قله‌ها زیر نور ماه.' },
    ],
  },
  {
    username: 'sol',
    displayName: 'Sol',
    bio: 'Early mornings, tall trees, deep breaths.',
    avatar: '/seed/av-nova.svg',
    posts: [
      { image: '/seed/post-forest.svg', width: 96, height: 72, ago: 1, caption: 'A quiet corner of the forest. No signal, no problem.' },
    ],
  },
];