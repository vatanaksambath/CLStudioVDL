// Story templates: viral formats learned from real Reels data
// (hook in the first second, one clear satisfying moment, a reason to follow).

export interface Template { id: string; name: string; guide: string }

export const TEMPLATES: Template[] = [
  {
    id: "build-series",
    name: "Day-by-day build series (Day 1/30)",
    guide: "A numbered series. Every episode is one day of building something by hand, with visible progress. " +
      "End every episode with a reason to watch the next day.",
  },
  {
    id: "life-hack",
    name: "Survival / life hack (step 1 → step 2 → result)",
    guide: "Each episode teaches ONE practical trick in 3 beats: step 1, step 2, the satisfying result. " +
      "The voiceover explains how, in plain words.",
  },
  {
    id: "cliffhanger",
    name: "Part 1 / Part 2 cliffhanger",
    guide: "Odd episodes end right before the answer (will it hold? what is inside?). Even episodes reveal it. " +
      "The caption asks viewers what they think will happen.",
  },
  {
    id: "animal-friend",
    name: "Animal friend (recurring cute character)",
    guide: "A cute wild animal lives with the main character. Cozy and funny moments only, never an injured " +
      "or suffering animal. Every episode is a small new moment of their friendship.",
  },
  {
    id: "restoration",
    name: "Restoration (before → after reveal)",
    guide: "Something old and abandoned is cleaned and restored. Beat 1: the ruined state, beat 2: the work, " +
      "beat 3: the beautiful reveal in golden light.",
  },
  {
    id: "dream-house",
    name: "Impossible dream houses (wow factor)",
    guide: "Each episode shows a breathtaking, unusual home (inside a waterfall, on a cliff, in a giant tree). " +
      "End with a question like 'Would you sleep here?'.",
  },
  {
    id: "legend",
    name: "Folk legend / story (narrated)",
    guide: "A traditional legend told in short cinematic scenes with narration. Each episode ends on a turning point.",
  },
  {
    id: "free",
    name: "Free idea (no format)",
    guide: "Follow the user's idea closely.",
  },
];

export const templateById = (id: string): Template => TEMPLATES.find(t => t.id === id) ?? TEMPLATES[TEMPLATES.length - 1];
