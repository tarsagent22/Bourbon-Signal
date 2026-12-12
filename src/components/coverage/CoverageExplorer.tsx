"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CoverageSearch } from "./CoverageSearch";
import type { CoverageContract } from "@/lib/coverage-model";
import { CoverageMap } from "./CoverageMap";
import { CoverageStatePanel } from "./CoverageStatePanel";
import { COVERAGE_REQUEST_DRAFT_KEY } from "./CoverageRequestForm";
import { CoverageRequestsCard } from "@/components/dashboard/CoverageRequestsCard";
import { trackCoverageEvent } from "@/lib/coverage-analytics-client";
import styles from "./coverage.module.css";

interface CoverageExplorerProps {
  options: { code: string; name: string }[];
  initialStateCode: string;
}

export function CoverageExplorer({ options, initialStateCode }: CoverageExplorerProps) {
  const pageViewTracked = useRef(false);
  const [selectedCode, setSelectedCode] = useState(options.some(s => s.code === initialStateCode) ? initialStateCode : "");
  const [contract, setContract] = useState<CoverageContract | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const [requestNumber, setRequestNumber] = useState(0);
  const [city, setCity] = useState("");
  const chosen = options.find(s => s.code === selectedCode);
  const selectedState = contract?.states.find(s => s.code === selectedCode);

  useEffect(() => {
    if (initialStateCode) return;
    try {
      const saved = sessionStorage.getItem("coverage.state");
      if (saved && options.some(s => s.code === saved)) setSelectedCode(saved);
    } catch { /* Private browsing can disable session storage. */ }
  }, [initialStateCode, options]);

  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    void fetch("/api/coverage", { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error("Coverage unavailable");
        const payload = await response.json();
        if (!Array.isArray(payload.states)) throw new Error("Missing states");
        if (!controller.signal.aborted) setContract(payload);
      }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [attempt]);

  useEffect(() => {
    if (pageViewTracked.current || !selectedCode) return;
    pageViewTracked.current = true;
    trackCoverageEvent("coverage_page_viewed", { state: selectedCode });
  }, [selectedCode]);

  const selectState = useCallback((stateCode: string) => {
    if (!options.some((state) => state.code === stateCode) || stateCode === selectedCode) return;
    try {
      window.sessionStorage.removeItem(COVERAGE_REQUEST_DRAFT_KEY);
      window.sessionStorage.setItem("coverage.state", stateCode);
    } catch { /* Search still works without storage. */ }
    setCity("");
    setRequestNumber(0);
    setSelectedCode(stateCode);
    window.history.replaceState(null, "", "/coverage?state=" + encodeURIComponent(stateCode));
    trackCoverageEvent("coverage_state_selected", { state: stateCode });
  }, [options, selectedCode]);

  return (
    <main className={styles.shell}>
      <div className={styles.atmosphere} aria-hidden="true" />
      <header className={styles.hero}>
        <p className={styles.eyebrow}>Bourbon Signal Coverage</p>
        <h1>Check coverage <em>near you.</em></h1>
        <p>Select a state, then search a city or store.</p>
      </header>

      <section className={styles.mobileSelector} aria-label="Choose a state">
        <label htmlFor="coverage-state-select">State</label>
        <select id="coverage-state-select" value={selectedCode} onChange={(event) => selectState(event.target.value)}>
          <option disabled value="">Choose a state</option>
          {options.map((state) => (
            <option key={state.code} value={state.code}>{state.name}</option>
          ))}
        </select>
        {chosen && <CoverageSearch key={chosen.code} stateCode={chosen.code} stateName={chosen.name} onCity={setCity}
          requestCity={selectedState ? value => { setCity(value); setRequestNumber(n => n + 1); } : undefined} />}
      </section>

      {!contract && <div className={styles.memberRequests} role="status">
        {failed ? <>The map couldn’t load. <button onClick={() => retry(n => n + 1)}>Try again</button></> : "Loading coverage map…"}
      </div>}
      {contract && <section className={styles.explorerGrid} aria-label="Coverage explorer">
        <div className={styles.mapColumn}>
          <CoverageMap states={contract.states} selectedCode={selectedCode} onSelect={selectState} />
          <details className={styles.stateList}>
            <summary>Browse all states</summary>
            <ul>
              {contract.states.map((state) => (
                <li key={state.code}>
                  <button type="button" aria-current={selectedCode === state.code ? "true" : undefined} onClick={() => selectState(state.code)}>
                    <strong>{state.name}</strong>
                    <span>{state.coverageStrengthLabel}</span>
                  </button>
                </li>
              ))}
            </ul>
          </details>
        </div>
        {selectedState ? <CoverageStatePanel key={selectedState.code} state={selectedState} city={city} requestNumber={requestNumber} /> :
          <aside className={styles.detailPanel}>Choose a state to see which stores and reports we cover.</aside>}
      </section>}
      <div className={styles.memberRequests}><CoverageRequestsCard emptyMode="hidden" /></div>
    </main>
  );
}
