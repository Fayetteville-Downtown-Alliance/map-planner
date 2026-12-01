const abbreviations = new Map([
  ['hwy', 'highway'], ['bus', 'business'],
  ['st', 'street'], ['ave', 'avenue'], ['blvd', 'boulevard'], ['rd', 'road'],
  ['sq', 'square'], ['ln', 'lane'], ['dr', 'drive'], ['pl', 'place'],
  ['ct', 'court'], ['pkwy', 'parkway'], ['n', 'north'], ['s', 'south'], ['e', 'east'], ['w', 'west'],
])

export function streetSearchTerms(text: string) {
  const words = text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[a-z0-9]+/g) ?? []
  if (words.length === 1 && (words[0] === 'and' || words[0].length === 1)) return words
  return words.filter(word => word !== 'and').map(word => abbreviations.get(word) ?? word)
}
