import { createContext } from 'react';
import type { User } from '../api/types';

export interface AuthContextValue {
  user: User | null;
  token: string | null;
  ready: boolean;
  login: (email: string, password: string, remember?: boolean) => Promise<User>;
  register: (
    input: {
      name: string;
      email: string;
      password: string;
      role: 'CANDIDATE' | 'COMPANY';
    },
    remember?: boolean,
  ) => Promise<User>;
  logout: () => void;
}

export const AuthContext = createContext<AuthContextValue | null>(null);
