import { cn } from "@/lib/utils";

type AppLogoProps = {
  className?: string;
};

export function AppLogo({ className }: AppLogoProps) {
  return (
    <img
      src="/favicon.ico"
      alt="Ledgerly logo"
      className={cn("size-10 shrink-0 rounded-xl object-cover", className)}
      decoding="async"
    />
  );
}
