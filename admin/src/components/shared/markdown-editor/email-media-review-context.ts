import { createContext } from 'react'
import type { EmailMediaReview } from '../email-composer/use-email-media-check'

export const EmailMediaReviewContext = createContext<EmailMediaReview | undefined>(undefined)
