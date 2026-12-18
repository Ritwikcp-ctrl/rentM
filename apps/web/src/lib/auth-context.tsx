'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { AuthTokenResponseDto, AuthUserDto, WalletSummaryDto } from '@compute/shared-types';
import { fetchCurrentUser, fetchWallet } from './api-client';

const STORAGE_KEY = 'compute_network_auth';

interface StoredAuth {
  accessToken: string;
  refreshToken: string;
  user: AuthUserDto;
}

interface AuthContextValue {
  user: AuthUserDto | null;
  accessToken: string | null;
  wallet: WalletSummaryDto | null;
  loading: boolean;
  setSession: (auth: AuthTokenResponseDto) => void;
  refreshWallet: () => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [user, setUser] = useState<AuthUserDto | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [wallet, setWallet] = useState<WalletSummaryDto | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshWallet = useCallback(async () => {
    if (!accessToken) {
      setWallet(null);
      return;
    }
    try {
      const nextWallet = await fetchWallet(accessToken);
      setWallet(nextWallet);
    } catch {
      // Ignore wallet refresh failure when token is invalid or offline
    }
  }, [accessToken]);

  useEffect(() => {
    let active = true;
    async function hydrate(): Promise<void> {
      try {
        const raw = window.localStorage.getItem(STORAGE_KEY);
        if (!raw) {
          return;
        }
        const parsed = JSON.parse(raw) as StoredAuth;
        const freshUser = await fetchCurrentUser(parsed.accessToken);
        const freshWallet = await fetchWallet(parsed.accessToken);
        if (!active) {
          return;
        }
        setUser(freshUser);
        setAccessToken(parsed.accessToken);
        setWallet(freshWallet);
      } catch {
        window.localStorage.removeItem(STORAGE_KEY);
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }
    void hydrate();
    return () => {
      active = false;
    };
  }, []);

  const setSession = useCallback((auth: AuthTokenResponseDto) => {
    const stored: StoredAuth = {
      accessToken: auth.accessToken,
      refreshToken: auth.refreshToken,
      user: auth.user,
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
    setAccessToken(auth.accessToken);
    setUser(auth.user);
    void fetchWallet(auth.accessToken)
      .then(setWallet)
      .catch(() => setWallet(null));
  }, []);

  const logout = useCallback(() => {
    window.localStorage.removeItem(STORAGE_KEY);
    setAccessToken(null);
    setUser(null);
    setWallet(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{ user, accessToken, wallet, loading, setSession, refreshWallet, logout }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
