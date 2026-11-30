import React from "react";
import ReactDOM from "react-dom/client";
import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import "./index.css";
import Layout from "./components/Layout";
import Home from "./pages/Home";
import Docs from "./pages/Docs";
import Playground from "./pages/Playground";
import ReviewOverview from "./pages/ReviewOverview";
import ReviewFindings from "./pages/ReviewFindings";
import ReviewFix from "./pages/ReviewFix";

// HashRouter so the static build works on any host without rewrite rules.
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <HashRouter>
      <Layout>
        <Routes>
          {/* part 1: the app */}
          <Route path="/" element={<Home />} />
          <Route path="/docs" element={<Docs />} />
          <Route path="/playground" element={<Playground />} />
          {/* part 2: the Well-Architected review */}
          <Route path="/review" element={<ReviewOverview />} />
          <Route path="/review/findings" element={<ReviewFindings />} />
          <Route path="/review/fix" element={<ReviewFix />} />
          <Route path="/hackathon" element={<Navigate to="/review" replace />} />
          <Route path="*" element={<Home />} />
        </Routes>
      </Layout>
    </HashRouter>
  </React.StrictMode>,
);
