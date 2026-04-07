import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import { Search, Download, Loader2, ExternalLink, CheckCircle2, AlertCircle, Trash2, Plus, Globe } from "lucide-react";
import { INITIAL_ORGANIZATIONS } from "./constants";

interface Organization {
  name: string;
  website: string;
  selected: boolean;
}

interface Job {
  title: string;
  location: string;
  type: string;
  link: string;
  org: string;
}

interface ScrapeResult {
  org: string;
  website: string;
  careersUrl?: string;
  jobs: Job[];
  error?: string;
}

export default function App() {
  const [organizations, setOrganizations] = useState<Organization[]>(
    INITIAL_ORGANIZATIONS.map(org => ({ ...org, selected: true }))
  );
  const [newOrgName, setNewOrgName] = useState("");
  const [newOrgUrl, setNewOrgUrl] = useState("");
  const [isFetchingOrgs, setIsFetchingOrgs] = useState(false);
  const [isScraping, setIsScraping] = useState(false);
  const [results, setResults] = useState<ScrapeResult[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [currentScrapingOrg, setCurrentScrapingOrg] = useState<string | null>(null);
  const [showOnlyWithJobs, setShowOnlyWithJobs] = useState(false);

  const fetchOrganizations = async () => {
    setIsFetchingOrgs(true);
    setError(null);
    try {
      const response = await fetch("/api/organizations");
      if (!response.ok) {
        throw new Error(`Failed to fetch: ${response.statusText}`);
      }
      const extracted = await response.json();
      
      if (extracted && extracted.length > 0) {
        const formatted = extracted.map((org: any) => ({
          ...org,
          selected: true,
          website: org.website.startsWith("http") ? org.website : `https://${org.website}`
        }));
        
        setOrganizations(prev => {
          const existing = new Set(prev.map(p => p.website));
          const unique = formatted.filter((f: any) => !existing.has(f.website));
          return [...prev, ...unique];
        });
        return formatted;
      } else {
        setError("No organizations found in the database.");
      }
      return [];
    } catch (err: any) {
      setError("Failed to fetch organizations: " + err.message);
      return [];
    } finally {
      setIsFetchingOrgs(false);
    }
  };

  const bulkProcess = async () => {
    setError(null);
    
    // 1. If list is empty, try to fetch first
    if (organizations.length === 0) {
      const fetched = await fetchOrganizations();
      if (!fetched || fetched.length === 0) {
        setError("No organizations found to process. Please add some manually or try fetching again.");
        return;
      }
    } else {
      // Select all if not empty
      setOrganizations(prev => prev.map(o => ({ ...o, selected: true })));
    }

    // 2. Start scraping (need to wait for state update or pass orgs directly)
    // To be safe, let's pass the orgs to startScraping or use the current state
    await startScraping(true); // Pass true to indicate "all"
  };

  const toggleAll = () => {
    const allSelected = organizations.every(o => o.selected);
    setOrganizations(organizations.map(o => ({ ...o, selected: !allSelected })));
  };

  const addOrganization = () => {
    if (!newOrgName || !newOrgUrl) return;
    let url = newOrgUrl.trim();
    if (!url.startsWith("http")) url = "https://" + url;
    
    setOrganizations([
      ...organizations,
      { name: newOrgName, website: url, selected: true }
    ]);
    setNewOrgName("");
    setNewOrgUrl("");
  };

  const toggleSelect = (index: number) => {
    const updated = [...organizations];
    updated[index].selected = !updated[index].selected;
    setOrganizations(updated);
  };

  const removeOrg = (index: number) => {
    setOrganizations(organizations.filter((_, i) => i !== index));
  };

  const findCareersPage = async (website: string): Promise<string | null> => {
    try {
      const response = await fetch(`/api/proxy?url=${encodeURIComponent(website)}`);
      const html = await response.text();
      const parser = new DOMParser();
      const doc = parser.parseFromString(html, "text/html");
      
      const links = Array.from(doc.querySelectorAll("a"));
      let careersLink = "";
      
      for (const link of links) {
        const text = link.textContent?.toLowerCase() || "";
        const href = link.getAttribute("href");
        if (href && (text.includes("career") || text.includes("job") || text.includes("work with us") || text.includes("join our team") || text.includes("openings"))) {
          if (href.startsWith("http")) {
            careersLink = href;
          } else {
            const base = new URL(website).origin;
            careersLink = new URL(href, base).href;
          }
          break;
        }
      }

      return careersLink || website; // Fallback to main site if no careers link found
    } catch (e) {
      return website;
    }
  };

  const scrapeJobs = async (url: string, orgName: string): Promise<Job[]> => {
    try {
      const response = await fetch(`/api/proxy?url=${encodeURIComponent(url)}`);
      const html = await response.text();
      
      const parser = new DOMParser();
      const doc = parser.parseFromString(html, "text/html");
      
      // Clean up unnecessary elements to focus on content
      doc.querySelectorAll("script, style, nav, footer, header, svg, iframe, noscript").forEach(el => el.remove());

      const jobs: Job[] = [];
      const seenLinks = new Set<string>();

      // 1. Check for common job board patterns (Greenhouse, Lever, etc.)
      const jobContainers = doc.querySelectorAll([
        ".opening", ".posting", ".job-post", ".job-listing", ".career-item", 
        "[class*='job-']", "[id*='job-']", ".jobs-list li", "tr.job",
        ".resumator-job-view", ".job-row"
      ].join(","));

      if (jobContainers.length > 0) {
        jobContainers.forEach(container => {
          const linkEl = container.querySelector("a");
          if (!linkEl) return;

          let link = linkEl.getAttribute("href") || "";
          if (link && !link.startsWith("http")) {
            try {
              const base = new URL(url).origin;
              link = new URL(link, base).href;
            } catch (e) { /* ignore */ }
          }

          if (seenLinks.has(link)) return;
          seenLinks.add(link);

          // Try to find title
          const titleEl = container.querySelector("h1, h2, h3, h4, h5, strong, .title, [class*='title']");
          const title = titleEl?.textContent?.trim() || linkEl.textContent?.trim() || "Untitled Position";

          // Try to find location/type
          const text = container.textContent || "";
          const locationMatch = text.match(/(Remote|Hybrid|On-site|[\w\s]+, \w{2})/i);
          const typeMatch = text.match(/(Full-time|Part-time|Contract|Internship)/i);

          jobs.push({
            org: orgName,
            title,
            link,
            location: locationMatch ? locationMatch[0] : "Check website",
            type: typeMatch ? typeMatch[0] : "Not specified"
          });
        });
      }

      // 2. Fallback: Look for any links that look like job applications
      if (jobs.length === 0) {
        const allLinks = Array.from(doc.querySelectorAll("a"));
        allLinks.forEach(linkEl => {
          const href = linkEl.getAttribute("href") || "";
          const text = linkEl.textContent?.trim() || "";
          
          // Heuristic for job links
          const isJobLink = /jobs\/|careers\/|apply|opening|position/i.test(href) || 
                           /apply|view job|details|open position/i.test(text);

          if (isJobLink && href.length > 5 && !seenLinks.has(href)) {
            let fullHref = href;
            if (!href.startsWith("http")) {
              try {
                const base = new URL(url).origin;
                fullHref = new URL(href, base).href;
              } catch (e) { return; }
            }

            if (seenLinks.has(fullHref)) return;
            seenLinks.add(fullHref);

            // Look for a nearby title (often the link text itself or a parent heading)
            let title = text;
            if (title.length < 3 || /apply|details|view/i.test(title)) {
              const heading = linkEl.closest("div, section, li")?.querySelector("h1, h2, h3, h4, strong");
              if (heading) title = heading.textContent?.trim() || title;
            }

            if (title.length > 3) {
              jobs.push({
                org: orgName,
                title,
                link: fullHref,
                location: "Check website",
                type: "Not specified"
              });
            }
          }
        });
      }

      return jobs;
    } catch (e) {
      console.error(`Error scraping ${orgName}:`, e);
      return [];
    }
  };

  const startScraping = async (all = false) => {
    const selected = all ? organizations : organizations.filter(o => o.selected);
    if (selected.length === 0) return;

    setIsScraping(true);
    setResults([]);
    setError(null);

    const newResults: ScrapeResult[] = [];

    for (const org of selected) {
      setCurrentScrapingOrg(org.name);
      try {
        const careersUrl = await findCareersPage(org.website);
        const jobs = await scrapeJobs(careersUrl || org.website, org.name);
        newResults.push({
          org: org.name,
          website: org.website,
          careersUrl: careersUrl || undefined,
          jobs
        });
        setResults([...newResults]); // Update UI incrementally
      } catch (err: any) {
        newResults.push({
          org: org.name,
          website: org.website,
          jobs: [],
          error: err.message
        });
        setResults([...newResults]);
      }
    }

    setIsScraping(false);
    setCurrentScrapingOrg(null);
  };

  const downloadCSV = () => {
    const allJobs = results.flatMap(r => r.jobs);
    if (allJobs.length === 0) return;

    try {
      const headers = ["org", "title", "location", "type", "link"];
      const csvRows = [
        headers.join(","),
        ...allJobs.map(job => 
          headers.map(header => {
            const val = (job as any)[header] || "";
            const escaped = String(val).replace(/"/g, '""');
            return `"${escaped}"`;
          }).join(",")
        )
      ];
      const csv = csvRows.join("\n");
      
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.setAttribute("href", url);
      link.setAttribute("download", `impact_jobs_${new Date().toISOString().split('T')[0]}.csv`);
      link.style.visibility = "hidden";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err) {
      console.error("CSV generation failed", err);
    }
  };

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900 font-sans p-6 md:p-12">
      <div className="max-w-6xl mx-auto">
        <header className="mb-12 flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div>
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2 bg-neutral-900 rounded-lg">
                <Globe className="w-6 h-6 text-white" />
              </div>
              <h1 className="text-4xl font-bold tracking-tight">Impact Job Scraper</h1>
            </div>
            <p className="text-neutral-500 text-lg max-w-2xl">
              Extract job listings from social impact organizations. Add organizations manually or try to pull from the Greater Good Studio database.
            </p>
          </div>
          
          {results.length > 0 && (
            <button
              onClick={downloadCSV}
              className="flex items-center gap-2 px-6 py-3 bg-neutral-900 text-white rounded-xl font-semibold hover:bg-neutral-800 transition-all shadow-lg shadow-neutral-200"
            >
              <Download className="w-5 h-5" />
              Export CSV ({results.flatMap(r => r.jobs).length} Jobs)
            </button>
          )}
        </header>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Left Column: Organization List */}
          <div className="lg:col-span-4 space-y-6">
            <div className="bg-white rounded-3xl p-6 shadow-sm border border-neutral-200">
              <h2 className="text-xl font-semibold mb-6 flex items-center gap-2">
                <Search className="w-5 h-5 text-neutral-400" />
                Organizations
              </h2>
              
              <div className="space-y-4 mb-8">
                <div className="grid grid-cols-1 gap-3">
                  <input
                    type="text"
                    placeholder="Organization Name"
                    className="w-full px-4 py-3 rounded-xl border border-neutral-200 focus:outline-none focus:ring-2 focus:ring-neutral-900/10 transition-all"
                    value={newOrgName}
                    onChange={(e) => setNewOrgName(e.target.value)}
                  />
                  <input
                    type="text"
                    placeholder="Website (e.g. example.com)"
                    className="w-full px-4 py-3 rounded-xl border border-neutral-200 focus:outline-none focus:ring-2 focus:ring-neutral-900/10 transition-all"
                    value={newOrgUrl}
                    onChange={(e) => setNewOrgUrl(e.target.value)}
                  />
                  <button
                    onClick={addOrganization}
                    className="w-full bg-neutral-100 text-neutral-900 py-3 rounded-xl font-bold hover:bg-neutral-200 transition-colors flex items-center justify-center gap-2"
                  >
                    <Plus className="w-5 h-5" /> Add to List
                  </button>
                </div>
                
                <div className="relative py-2">
                  <div className="absolute inset-0 flex items-center" aria-hidden="true">
                    <div className="w-full border-t border-neutral-100"></div>
                  </div>
                  <div className="relative flex justify-center text-xs">
                    <span className="px-3 bg-white text-neutral-400 font-medium uppercase tracking-wider">or</span>
                  </div>
                </div>

                <button
                  onClick={fetchOrganizations}
                  disabled={isFetchingOrgs}
                  className="w-full border-2 border-dashed border-neutral-200 text-neutral-500 py-3 rounded-xl font-bold hover:border-neutral-900 hover:text-neutral-900 transition-all flex items-center justify-center gap-2"
                >
                  {isFetchingOrgs ? <Loader2 className="w-5 h-5 animate-spin" /> : "Fetch from Database"}
                </button>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between text-sm font-medium text-neutral-400 px-2">
                  <span>{organizations.length} Organizations</span>
                  <div className="flex gap-4">
                    <button 
                      onClick={toggleAll}
                      className="hover:text-neutral-900 transition-colors"
                    >
                      {organizations.every(o => o.selected) ? "Deselect All" : "Select All"}
                    </button>
                    <button 
                      onClick={() => setOrganizations([])}
                      className="hover:text-red-500 transition-colors"
                    >
                      Clear All
                    </button>
                  </div>
                </div>
                
                <div className="max-h-[400px] overflow-y-auto space-y-2 pr-2 custom-scrollbar">
                  <AnimatePresence initial={false}>
                    {organizations.map((org, idx) => (
                      <motion.div
                        key={idx}
                        initial={{ opacity: 0, scale: 0.95 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.95 }}
                        className={`flex items-center justify-between p-4 rounded-2xl border transition-all ${org.selected ? 'bg-neutral-900 text-white border-neutral-900' : 'bg-white text-neutral-600 border-neutral-100 hover:border-neutral-200'}`}
                      >
                        <div className="flex items-center gap-4 overflow-hidden flex-1 cursor-pointer" onClick={() => toggleSelect(idx)}>
                          <div className={`w-5 h-5 rounded-md border flex items-center justify-center transition-colors ${org.selected ? 'bg-white border-white' : 'border-neutral-300'}`}>
                            {org.selected && <CheckCircle2 className="w-4 h-4 text-neutral-900" />}
                          </div>
                          <div className="truncate">
                            <p className="font-bold text-sm truncate">{org.name}</p>
                            <p className={`text-xs truncate ${org.selected ? 'text-neutral-400' : 'text-neutral-400'}`}>{org.website}</p>
                          </div>
                        </div>
                        <button
                          onClick={(e) => { e.stopPropagation(); removeOrg(idx); }}
                          className={`p-2 transition-colors ${org.selected ? 'text-neutral-500 hover:text-white' : 'text-neutral-300 hover:text-red-500'}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </motion.div>
                    ))}
                  </AnimatePresence>
                  {organizations.length === 0 && (
                    <div className="text-center py-12 px-4 border-2 border-dashed border-neutral-100 rounded-3xl">
                      <p className="text-neutral-400 text-sm">Add organizations to start scraping.</p>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 mt-8">
                <button
                  onClick={bulkProcess}
                  disabled={isScraping || isFetchingOrgs}
                  className="bg-neutral-100 text-neutral-900 py-4 rounded-2xl font-bold hover:bg-neutral-200 disabled:bg-neutral-50 disabled:text-neutral-300 transition-all flex items-center justify-center gap-3"
                >
                  {isScraping ? (
                    <Loader2 className="w-6 h-6 animate-spin" />
                  ) : (
                    <Globe className="w-6 h-6" />
                  )}
                  Bulk Process
                </button>
                <button
                  onClick={startScraping}
                  disabled={isScraping || organizations.filter(o => o.selected).length === 0}
                  className="bg-neutral-900 text-white py-4 rounded-2xl font-bold hover:bg-neutral-800 disabled:bg-neutral-200 disabled:text-neutral-400 transition-all flex items-center justify-center gap-3 shadow-xl shadow-neutral-200"
                >
                  {isScraping ? (
                    <>
                      <Loader2 className="w-6 h-6 animate-spin" />
                      Scraping...
                    </>
                  ) : (
                    <>
                      <Search className="w-6 h-6" />
                      Scrape Selected
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Right Column: Results */}
          <div className="lg:col-span-8 space-y-6">
            {error && (
              <motion.div 
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                className="bg-amber-50 border border-amber-100 text-amber-800 p-5 rounded-3xl flex items-start gap-4 shadow-sm"
              >
                <AlertCircle className="w-6 h-6 mt-0.5 flex-shrink-0 text-amber-500" />
                <div className="text-sm font-medium leading-relaxed">{error}</div>
              </motion.div>
            )}

            <div className="bg-white rounded-3xl p-8 shadow-sm border border-neutral-200 min-h-[600px] flex flex-col">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-8 gap-4">
                <h2 className="text-2xl font-bold">Job Listings</h2>
                <div className="flex flex-wrap items-center gap-4">
                  <div className="flex items-center gap-2 bg-neutral-50 px-3 py-1.5 rounded-xl border border-neutral-100">
                    <input
                      type="checkbox"
                      id="filterJobs"
                      className="w-4 h-4 accent-neutral-900 cursor-pointer"
                      checked={showOnlyWithJobs}
                      onChange={(e) => setShowOnlyWithJobs(e.target.checked)}
                    />
                    <label htmlFor="filterJobs" className="text-sm font-semibold cursor-pointer select-none">
                      Only with jobs
                    </label>
                  </div>
                  <div className="text-sm font-medium text-neutral-400">
                    {results.reduce((acc, r) => acc + r.jobs.length, 0)} Total Jobs
                  </div>
                </div>
              </div>

              <div className="flex-1 space-y-6">
                {results.filter(res => !showOnlyWithJobs || res.jobs.length > 0).length === 0 && !isScraping && (
                  <div className="flex flex-col items-center justify-center h-full text-neutral-300 py-32">
                    <div className="w-20 h-20 bg-neutral-50 rounded-full flex items-center justify-center mb-6">
                      <Search className="w-10 h-10 opacity-20" />
                    </div>
                    <p className="text-lg font-medium">No results to display</p>
                    <p className="text-sm">
                      {showOnlyWithJobs && results.length > 0 
                        ? "No organizations found with active jobs." 
                        : "Add organizations and click 'Start Scraper' to begin."}
                    </p>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-6">
                  {results
                    .filter(res => !showOnlyWithJobs || res.jobs.length > 0)
                    .map((res, idx) => (
                    <motion.div
                      key={idx}
                      initial={{ opacity: 0, y: 20 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="group"
                    >
                      <div className="flex items-center justify-between mb-4 px-2">
                        <div className="flex items-center gap-3">
                          <div className="w-10 h-10 bg-neutral-900 rounded-xl flex items-center justify-center text-white font-bold text-lg">
                            {res.org.charAt(0)}
                          </div>
                          <div>
                            <h3 className="font-bold text-lg text-neutral-900">{res.org}</h3>
                            <div className="flex items-center gap-3">
                              <a href={res.website} target="_blank" rel="noopener noreferrer" className="text-xs text-neutral-400 hover:text-neutral-900 flex items-center gap-1">
                                {new URL(res.website).hostname} <ExternalLink className="w-3 h-3" />
                              </a>
                              {res.careersUrl && res.careersUrl !== res.website && (
                                <a href={res.careersUrl} target="_blank" rel="noopener noreferrer" className="text-xs text-neutral-400 hover:text-neutral-900 flex items-center gap-1">
                                  Careers Page <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                        <div className={`px-4 py-1.5 rounded-full text-xs font-bold uppercase tracking-wider ${res.jobs.length > 0 ? 'bg-green-50 text-green-600' : 'bg-neutral-50 text-neutral-400'}`}>
                          {res.jobs.length} Jobs
                        </div>
                      </div>

                      {res.error && (
                        <div className="mx-2 mb-4 p-3 bg-red-50 text-red-600 text-xs rounded-xl flex items-center gap-2">
                          <AlertCircle className="w-4 h-4" /> {res.error}
                        </div>
                      )}

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {res.jobs.map((job, jIdx) => (
                          <motion.div 
                            key={jIdx}
                            whileHover={{ y: -4 }}
                            className="p-5 bg-white rounded-2xl border border-neutral-100 shadow-sm hover:shadow-xl hover:border-neutral-200 transition-all flex flex-col justify-between"
                          >
                            <div>
                              <h4 className="font-bold text-neutral-900 mb-2 leading-tight">{job.title}</h4>
                              <div className="flex flex-wrap gap-2 mb-4">
                                {job.location && (
                                  <span className="px-2.5 py-1 bg-neutral-50 text-neutral-500 rounded-lg text-[10px] font-bold uppercase tracking-wider">
                                    {job.location}
                                  </span>
                                )}
                                {job.type && (
                                  <span className="px-2.5 py-1 bg-neutral-50 text-neutral-500 rounded-lg text-[10px] font-bold uppercase tracking-wider">
                                    {job.type}
                                  </span>
                                )}
                              </div>
                            </div>
                            {job.link && (
                              <a
                                href={job.link}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="w-full py-2.5 bg-neutral-50 text-neutral-900 rounded-xl text-xs font-bold hover:bg-neutral-900 hover:text-white transition-all flex items-center justify-center gap-2"
                              >
                                View Details <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </motion.div>
                        ))}
                      </div>
                      
                      {res.jobs.length === 0 && !res.error && (
                        <div className="mx-2 p-8 border-2 border-dashed border-neutral-50 rounded-3xl text-center">
                          <p className="text-neutral-300 text-sm font-medium">No active listings found for this organization.</p>
                        </div>
                      )}
                    </motion.div>
                  ))}
                  
                  {isScraping && (
                    <div className="animate-pulse space-y-6">
                      <div className="flex items-center gap-3 px-2">
                        <div className="w-10 h-10 bg-neutral-100 rounded-xl"></div>
                        <div className="space-y-2">
                          <div className="h-4 bg-neutral-100 rounded w-32"></div>
                          <div className="h-3 bg-neutral-100 rounded w-48"></div>
                        </div>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="h-32 bg-neutral-50 rounded-2xl"></div>
                        <div className="h-32 bg-neutral-50 rounded-2xl"></div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      
      <style>{`
        .custom-scrollbar::-webkit-scrollbar {
          width: 6px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: #e5e5e5;
          border-radius: 10px;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover {
          background: #d4d4d4;
        }
      `}</style>
    </div>
  );
}
