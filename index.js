import dynamic from "next/dynamic";

const PickupLeagueApp = dynamic(() => import("../components/PickupLeagueApp"), { ssr: false });

export default function Home() {
  return (
    <div
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "flex-start",
        justifyContent: "center",
        padding: "24px 12px",
        background: "#ede3cd",
      }}
    >
      <PickupLeagueApp />
    </div>
  );
}
