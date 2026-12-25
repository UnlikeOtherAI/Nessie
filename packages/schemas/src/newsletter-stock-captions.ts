import type { NewsletterStockIndustry, NewsletterStockSlot } from './newsletter-stock.js'

/**
 * What each stock picture shows, in a few words. An agent that lays out a page
 * cannot see the pictures, so it chooses and describes one by these.
 */
export const NEWSLETTER_STOCK_CAPTIONS: Record<NewsletterStockIndustry, Record<NewsletterStockSlot, string>> = {
  travel: {
    'hero-1': 'calm sea and a headland', 'hero-2': 'two hikers on a coast path', 'wide-1': 'open sea and sky',
    'story-1': 'winding coastal road', 'story-2': 'narrow stone village street', 'story-3': 'small ferry in a bay',
    'item-1': 'suitcase', 'item-2': 'camera', 'item-3': 'passport cover', 'item-4': 'straw hat',
    'item-5': 'travel cup', 'item-6': 'wash bag', 'tall-1': 'walker looking out to sea',
    'person-1': 'smiling woman with a scarf', 'person-2': 'smiling young man', 'person-3': 'smiling older woman',
  },
  food: {
    'hero-1': 'friends sharing a meal', 'hero-2': 'chef plating a restaurant dish',
    'wide-1': 'empty sunlit wall with a kitchen shelf',
    'story-1': 'tomatoes and basil on a board', 'story-2': 'baker holding a tray of bread',
    'story-3': 'bowl of fruit and vegetables', 'item-1': 'plate of roast carrots', 'item-2': 'sourdough loaf',
    'item-3': 'cup of coffee', 'item-4': 'jar of jam', 'item-5': 'croissant', 'item-6': 'red pear',
    'tall-1': 'waiter with a cup', 'person-1': 'smiling older man in an apron', 'person-2': 'smiling woman in an apron',
    'person-3': 'smiling man in an apron',
  },
  fashion: {
    'hero-1': 'woman choosing from a clothes rail', 'hero-2': 'woman in a green suit', 'wide-1': 'plain wall with a rail',
    'story-1': 'tailor fitting a jacket', 'story-2': 'linen jacket on a hanger', 'story-3': 'maker stitching leather',
    'item-1': 'cream knitted jumper', 'item-2': 'green handbag', 'item-3': 'black flat shoes', 'item-4': 'sunglasses',
    'item-5': 'green scarf', 'item-6': 'brown belt', 'tall-1': 'woman in a long coat',
    'person-1': 'smiling woman with curly hair', 'person-2': 'young man', 'person-3': 'smiling older woman',
  },
  beauty: {
    'hero-1': 'massage bed in a spa room', 'hero-2': 'facial treatment', 'wide-1': 'folded towels by a plain wall',
    'story-1': 'hands applying cream', 'story-2': 'hairdresser with a client', 'story-3': 'stone basin and towel',
    'item-1': 'jar of cream', 'item-2': 'dropper bottle', 'item-3': 'bar of soap', 'item-4': 'candle',
    'item-5': 'wooden body brush', 'item-6': 'tube of cream', 'tall-1': 'woman in a bathrobe',
    'person-1': 'smiling woman in white', 'person-2': 'smiling young woman in white', 'person-3': 'smiling man in white',
  },
  fitness: {
    'hero-1': 'bright empty studio with a wooden floor', 'hero-2': 'two people running in a park',
    'wide-1': 'plain studio wall and a rolled mat',
    'story-1': 'trainer guiding a squat', 'story-2': 'runner tying a shoe', 'story-3': 'woman stretching at a barre',
    'item-1': 'kettlebell', 'item-2': 'rolled mat', 'item-3': 'running shoes', 'item-4': 'steel water bottle',
    'item-5': 'dumbbell', 'item-6': 'rolled towel', 'tall-1': 'runner stretching by a lake',
    'person-1': 'smiling young woman', 'person-2': 'smiling man', 'person-3': 'smiling older woman',
  },
  technology: {
    'hero-1': 'team working in a bright office', 'hero-2': 'two engineers with a small device',
    'wide-1': 'plain blue wall and desk',
    'story-1': 'engineer working on a part', 'story-2': 'woman at a laptop', 'story-3': 'technician with a device',
    'item-1': 'laptop', 'item-2': 'circuit board', 'item-3': 'headphones', 'item-4': 'phone on a stand',
    'item-5': 'computer mouse', 'item-6': 'portable drive', 'tall-1': 'woman holding a laptop',
    'person-1': 'smiling person with short hair', 'person-2': 'smiling man with a beard', 'person-3': 'smiling woman',
  },
  construction: {
    'hero-1': 'timber house frame at sunset', 'hero-2': 'carpenter at work', 'wide-1': 'building frame against the sky',
    'story-1': 'timber roof joints', 'story-2': 'two builders reading a plan', 'story-3': 'stacked timber and a plane',
    'item-1': 'yellow hard hat', 'item-2': 'spirit level', 'item-3': 'cordless drill', 'item-4': 'bricks',
    'item-5': 'hammer', 'item-6': 'tape measure', 'tall-1': 'builder on site',
    'person-1': 'smiling woman in a hard hat', 'person-2': 'smiling man in a hard hat',
    'person-3': 'smiling young builder in a hard hat',
  },
  property: {
    'hero-1': 'family house', 'hero-2': 'agent with two people in a living room', 'wide-1': 'empty sunlit living room wall',
    'story-1': 'wooden kitchen', 'story-2': 'woman reading by a window', 'story-3': 'family in a hallway',
    'item-1': 'house keys', 'item-2': 'table lamp', 'item-3': 'armchair', 'item-4': 'house plant',
    'item-5': 'folded blanket', 'item-6': 'wall clock', 'tall-1': 'woman carrying flowers indoors',
    'person-1': 'smiling man in a jacket', 'person-2': 'smiling woman in a jacket', 'person-3': 'smiling older man',
  },
  health: {
    'hero-1': 'reception desk at a clinic', 'hero-2': 'nurse listening to a patient', 'wide-1': 'plain pale green wall',
    'story-1': 'carer with an older woman', 'story-2': 'physiotherapy exercise', 'story-3': 'dental treatment room',
    'item-1': 'stethoscope', 'item-2': 'first aid bag', 'item-3': 'glass of water with lemon', 'item-4': 'glasses',
    'item-5': 'blood pressure cuff', 'item-6': 'finger pulse meter', 'tall-1': 'nurse in a corridor',
    'person-1': 'smiling woman in scrubs', 'person-2': 'smiling man in scrubs', 'person-3': 'smiling older woman in scrubs',
  },
  education: {
    'hero-1': 'bright classroom', 'hero-2': 'students building a model', 'wide-1': 'green wall with a bench',
    'story-1': 'teacher at a whiteboard', 'story-2': 'tutor with a student', 'story-3': 'students in a science lesson',
    'item-1': 'stack of books', 'item-2': 'pot of pencils', 'item-3': 'green backpack', 'item-4': 'globe',
    'item-5': 'scissors', 'item-6': 'ring binder', 'tall-1': 'student reading',
    'person-1': 'smiling woman', 'person-2': 'smiling older man', 'person-3': 'smiling young woman',
  },
  business: {
    'hero-1': 'meeting room', 'hero-2': 'team in a meeting', 'wide-1': 'two people talking by a plain wall',
    'story-1': 'handshake across a table', 'story-2': 'adviser with a client', 'story-3': 'two people planning with samples',
    'item-1': 'notebook and pen', 'item-2': 'calculator', 'item-3': 'mug', 'item-4': 'leather folder',
    'item-5': 'card case', 'item-6': 'stapler', 'tall-1': 'woman walking with a folder',
    'person-1': 'smiling man in a jacket', 'person-2': 'smiling woman in a jacket', 'person-3': 'smiling older man in a suit',
  },
  events: {
    'hero-1': 'outdoor concert at dusk', 'hero-2': 'guests laughing at a dinner', 'wide-1': 'party under evening lights',
    'story-1': 'table laid for a wedding', 'story-2': 'speaker on a small stage', 'story-3': 'string quartet',
    'item-1': 'microphone', 'item-2': 'bouquet', 'item-3': 'string lights', 'item-4': 'tray of champagne glasses',
    'item-5': 'candle', 'item-6': 'folded napkin', 'tall-1': 'florist arranging flowers',
    'person-1': 'smiling woman', 'person-2': 'smiling man', 'person-3': 'smiling older woman',
  },
}
