// SUMMIT. prompt bank (DRAFT).
// B8: target is 150 prompts, AI-drafted and founder-reviewed.
// These 36 are starter drafts. Review, edit and add more before testing with friends.
// Categories: persuasive, fun, everyday.

const PROMPTS = [
  // Persuasive
  { category: "persuasive", text: "Should schools start later in the morning?" },
  { category: "persuasive", text: "Should homework be optional?" },
  { category: "persuasive", text: "Should every student learn a second language?" },
  { category: "persuasive", text: "Is social media doing more harm than good for teenagers?" },
  { category: "persuasive", text: "Should the voting age be lowered to 16?" },
  { category: "persuasive", text: "Should phones be banned during the school day?" },
  { category: "persuasive", text: "Is it better to be a specialist or a generalist?" },
  { category: "persuasive", text: "Should public transportation be free?" },
  { category: "persuasive", text: "Should students grade their teachers?" },
  { category: "persuasive", text: "Is competition good for learning?" },
  { category: "persuasive", text: "Should cities ban cars from their downtown areas?" },
  { category: "persuasive", text: "Should everyone do a year of community service after high school?" },

  // Fun and humorous
  { category: "fun", text: "Convince us that pineapple belongs on pizza." },
  { category: "fun", text: "Which animal would make the best class president, and why?" },
  { category: "fun", text: "Pitch a new holiday that everyone should celebrate." },
  { category: "fun", text: "Defend the snooze button." },
  { category: "fun", text: "If socks could talk, what would they complain about?" },
  { category: "fun", text: "Argue that cats are secretly running the world." },
  { category: "fun", text: "Sell us the most useless invention you can imagine." },
  { category: "fun", text: "Explain why your favorite snack deserves an award." },
  { category: "fun", text: "Which fictional world would be the worst place to live?" },
  { category: "fun", text: "Make the case for replacing handshakes with high fives." },
  { category: "fun", text: "Give a toast to the humble paperclip." },
  { category: "fun", text: "Convince an alien to visit Earth on vacation." },

  // Everyday and hypothetical
  { category: "everyday", text: "If you could master one skill overnight, what would it be?" },
  { category: "everyday", text: "Describe the best piece of advice you have ever received." },
  { category: "everyday", text: "If you could change one rule at your school, what would it be?" },
  { category: "everyday", text: "What makes someone a good friend?" },
  { category: "everyday", text: "If you had an extra hour every day, how would you use it?" },
  { category: "everyday", text: "What is one thing adults misunderstand about teenagers?" },
  { category: "everyday", text: "Would you rather travel to the past or the future?" },
  { category: "everyday", text: "What does success mean to you?" },
  { category: "everyday", text: "If you could have dinner with anyone from history, who would it be?" },
  { category: "everyday", text: "What is a small habit that makes a big difference?" },
  { category: "everyday", text: "If you could live anywhere for a year, where would you go?" },
  { category: "everyday", text: "What is the most important invention of the last 100 years?" }
];

// Level 2 follow-up questions (B2). Generic for now; AI-written follow-ups can come later.
const FOLLOW_UPS = [
  "What is the strongest argument against what you just said?",
  "Can you give one more real example that supports your point?",
  "If you had to sum up your answer in one sentence, what would it be?",
  "Who would disagree with you most, and what would you say to them?",
  "What would change your mind on this?"
];
