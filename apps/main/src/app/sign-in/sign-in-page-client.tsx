"use client";

import { SignIn, useAuth } from "@clerk/nextjs";
import { useEffect } from "react";

export function SignInPageClient({ redirectPath }: { redirectPath: string }) {
  const { isLoaded, userId } = useAuth();

  useEffect(() => {
    if (isLoaded && userId) {
      window.location.replace(redirectPath);
    }
  }, [isLoaded, redirectPath, userId]);

  return (
    <div className="flex min-h-[calc(100svh-12rem)] flex-col items-center justify-center px-4 py-12">
      {!isLoaded || userId ? null : (
        <SignIn
          routing="hash"
          forceRedirectUrl={redirectPath}
          fallbackRedirectUrl={redirectPath}
          withSignUp={false}
        />
      )}
    </div>
  );
}
