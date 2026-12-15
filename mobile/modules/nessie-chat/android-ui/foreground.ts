import { createContext, useContext } from 'react'

export const ChatForeground = createContext(true)
export const useChatForeground = () => useContext(ChatForeground)
