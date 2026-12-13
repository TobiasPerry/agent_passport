import type { ReactNode } from "react";
import { MissionControlProvider } from "@/components/shell/MissionControlProvider";

export default function MissionControlLayout({
  children,
}: {
  children: ReactNode;
}) {
  return <MissionControlProvider>{children}</MissionControlProvider>;
}
