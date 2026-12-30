// Shared study palette on the semantic tokens, so card states and review
// ratings read the same in light and dark mode on every page. Their names are
// in t.card and t.rating.

// Card states: one series palette for the deck pages and the Stats charts.
export const cardStates = [
  { key: 'new', className: 'bg-brand/40' },
  { key: 'learning', className: 'bg-warning' },
  { key: 'review', className: 'bg-success' },
] as const

// Review ratings 1–4: Again / Hard / Good / Easy.
export const ratingStyles = [
  {
    rating: 1,
    key: 'again',
    text: 'text-destructive',
    fill: 'bg-destructive',
  },
  {
    rating: 2,
    key: 'hard',
    text: 'text-warning',
    fill: 'bg-warning',
  },
  {
    rating: 3,
    key: 'good',
    text: 'text-brand',
    fill: 'bg-brand',
  },
  {
    rating: 4,
    key: 'easy',
    text: 'text-success',
    fill: 'bg-success',
  },
] as const
