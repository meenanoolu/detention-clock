import React, { useCallback, useEffect, useState } from "react";
import ForgeReconciler, {
  Button, DynamicTable, Heading, Inline, Label, SectionMessage, Select, Stack, Strong, Text, Textfield,
} from "@forge/react";
import { invoke } from "@forge/bridge";
import { StateLozenge } from "./common.jsx";

const head = {
  cells: ["Work item", "State", "Carrier", "Reference", "On clock", "Starts in (min)", "Exposure"].map((c) => ({ key: c, content: c, isSortable: c !== "State" })),
};

const Setup = () => {
  const [s, setS] = useState(null);
  const [t, setT] = useState({ freeMinutes: "120", ratePerHour: "75", incrementMinutes: "15", capUsd: "0", startRule: "later" });
  const [saved, setSaved] = useState(false);
  useEffect(() => { invoke("getSetup").then((r) => { setS(r); if (r?.terms) setT(Object.fromEntries(Object.entries(r.terms).map(([k, v]) => [k, String(v)]))); }); }, []);
  const set = (k) => (e) => setT({ ...t, [k]: e.target.value });
  const save = async () => { await invoke("saveTerms", { carrier: "_default", ...t }); setSaved(true); };
  if (!s) return null;
  return (
    <Stack space="space.100">
      <Heading size="small">Default contract terms</Heading>
      <Inline space="space.100" shouldWrap>
        <Stack><Label labelFor="fm">Free minutes</Label><Textfield id="fm" value={t.freeMinutes} onChange={set("freeMinutes")} /></Stack>
        <Stack><Label labelFor="rt">Rate per hour ($)</Label><Textfield id="rt" value={t.ratePerHour} onChange={set("ratePerHour")} /></Stack>
        <Stack><Label labelFor="inc">Increment (min)</Label><Textfield id="inc" value={t.incrementMinutes} onChange={set("incrementMinutes")} /></Stack>
        <Stack><Label labelFor="cap">Cap ($, 0 = none)</Label><Textfield id="cap" value={t.capUsd} onChange={set("capUsd")} /></Stack>
        <Stack>
          <Label labelFor="sr">Clock starts at</Label>
          <Select inputId="sr" value={{ label: t.startRule, value: t.startRule }} onChange={(o) => setT({ ...t, startRule: o.value })}
            options={[{ label: "later", value: "later" }, { label: "arrival", value: "arrival" }, { label: "appointment", value: "appointment" }]} />
        </Stack>
      </Inline>
      <Button onClick={save}>Save terms</Button>
      {saved ? <Text>Saved.</Text> : null}
      <Heading size="small">Yard system integration</Heading>
      <Text>POST gate events as JSON to this URL with header Authorization: Bearer (token below).</Text>
      <Text>{s.url || "URL unavailable here. Run: forge webtrigger create"}</Text>
      <Text>Token: {s.token}</Text>
      <Text>Body: type is gate_in, dock_in, departed or carrier_delay. Include issueKey or reference, optional at, minutes and note.</Text>
    </Stack>
  );
};

const App = () => {
  const [d, setD] = useState(null);
  const [show, setShow] = useState(false);
  const load = useCallback(async () => setD(await invoke("getBoard")), []);
  useEffect(() => { load(); const t = setInterval(load, 60000); return () => clearInterval(t); }, [load]);
  const seed = async () => { await invoke("seedDemo"); load(); };
  if (!d) return <Text>Loading...</Text>;
  if (d.error) return <SectionMessage appearance="error"><Text>{d.error}</Text></SectionMessage>;
  const rows = d.loads.map((l) => ({
    key: l.issueKey,
    cells: [
      { key: l.issueKey, content: l.issueKey },
      { key: l.state, content: <StateLozenge state={l.state} /> },
      { key: l.carrier, content: l.carrier || "-" },
      { key: l.reference, content: l.reference || "-" },
      { key: l.elapsedMinutes, content: l.elapsed },
      { key: l.minutesToDetention ?? 99999, content: l.minutesToDetention ?? "-" },
      { key: l.exposureCents, content: l.exposure },
    ],
  }));
  return (
    <Stack space="space.200">
      <Heading size="large">Detention exposure: {d.totalExposure}</Heading>
      <Text>{d.accruingCount} accruing · {d.endingCount} ending within the warning window</Text>
      <DynamicTable head={head} rows={rows} rowsPerPage={10} emptyView="No active loads. Seed demo data or track a Jira work item as a load." />
      <Inline space="space.100">
        <Button onClick={seed}>Seed demo data</Button>
        <Button onClick={load}>Refresh</Button>
        <Button appearance="subtle" onClick={() => setShow(!show)}>{show ? "Hide setup" : "Setup and integration"}</Button>
      </Inline>
      {show ? <Setup /> : null}
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);
