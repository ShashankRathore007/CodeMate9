-- =============================================================================
-- CodeMate Database Migration: 0003_curriculum_seed.sql
-- Default academic-year learning paths & non-secret system settings.
-- (Contains NO fake student accounts, stats, or submissions.)
-- =============================================================================

insert into public.learning_paths (academic_year, topic, slug, description, order_index, difficulty, prerequisites, estimated_hours)
values
  -- First Year
  (1, 'Programming Fundamentals', 'y1-programming-fundamentals', 'Variables, conditionals, I/O, functions, and problem decomposition.', 1, 'easy', '{}', 6),
  (1, 'Loops & Patterns', 'y1-loops-patterns', 'For/while loops, nested iteration, time complexity intuition.', 2, 'easy', '{"y1-programming-fundamentals"}', 5),
  (1, 'Arrays', 'y1-arrays', 'Traversal, prefix sums, two pointers, sliding window basics.', 3, 'easy', '{"y1-loops-patterns"}', 8),
  (1, 'Strings', 'y1-strings', 'String manipulation, frequency counting, palindromes, parsing.', 4, 'easy', '{"y1-arrays"}', 6),
  (1, 'Basic Mathematics', 'y1-basic-math', 'GCD/LCM, primes, modular arithmetic, divisibility, combinatorics basics.', 5, 'easy', '{"y1-loops-patterns"}', 6),

  -- Second Year
  (2, 'Binary Search', 'y2-binary-search', 'Search space reduction, lower/upper bound, binary search on answer.', 1, 'medium', '{"y1-arrays"}', 7),
  (2, 'Sorting', 'y2-sorting', 'Merge sort, quicksort, custom comparators, greedy with sorting.', 2, 'easy', '{"y1-arrays"}', 6),
  (2, 'Recursion & Backtracking', 'y2-recursion', 'Call stack tracing, subsets, permutations, pruning strategies.', 3, 'medium', '{"y1-programming-fundamentals"}', 8),
  (2, 'Hashing', 'y2-hashing', 'Hash maps, sets, rolling sums, grouping and frequency patterns.', 4, 'easy', '{"y1-arrays","y1-strings"}', 6),
  (2, 'Linked Lists', 'y2-linked-lists', 'Singly/doubly linked lists, fast/slow pointers, reversal, cycle detection.', 5, 'medium', '{"y1-programming-fundamentals"}', 7),
  (2, 'Stacks & Queues', 'y2-stacks-queues', 'Monotonic stacks, deque sliding window, expression evaluation.', 6, 'medium', '{"y1-arrays"}', 8),

  -- Third Year
  (3, 'Trees & BST', 'y3-trees-bst', 'DFS/BFS traversals, LCA, diameter, BST invariants, tree DP basics.', 1, 'medium', '{"y2-recursion"}', 10),
  (3, 'Graphs', 'y3-graphs', 'BFS, DFS, Dijkstra, Bellman-Ford, topological sort, DSU, MST.', 2, 'hard', '{"y2-stacks-queues","y3-trees-bst"}', 14),
  (3, 'Dynamic Programming', 'y3-dynamic-programming', 'Memoization, tabulation, knapsack, LIS, LCS, bitmask/tree DP.', 3, 'hard', '{"y2-recursion"}', 16),
  (3, 'Advanced DSA', 'y3-advanced-dsa', 'Segment trees, Fenwick trees, tries, sparse tables.', 4, 'hard', '{"y3-trees-bst"}', 12),
  (3, 'Competitive Programming', 'y3-competitive-programming', 'Contest strategy, constructive algorithms, game theory, stress testing.', 5, 'hard', '{"y3-graphs","y3-dynamic-programming"}', 12),

  -- Fourth Year
  (4, 'Advanced Problem Solving', 'y4-advanced-problem-solving', 'Hybrid paradigms, optimization, proofs, and multi-constraint problems.', 1, 'hard', '{"y3-dynamic-programming","y3-graphs"}', 12),
  (4, 'Interview Preparation', 'y4-interview-prep', 'High-frequency patterns, complexity analysis, edge cases, mock reviews.', 2, 'medium', '{"y3-trees-bst","y3-dynamic-programming"}', 14),
  (4, 'Competitive Programming Mastery', 'y4-cp-mastery', 'Flow/matching, heavy-light decomposition, string algorithms (KMP/Z/SA).', 3, 'hard', '{"y3-competitive-programming"}', 16),
  (4, 'Advanced Algorithms', 'y4-advanced-algorithms', 'Approximation, randomized algorithms, computational geometry, FFT intro.', 4, 'hard', '{"y3-advanced-dsa"}', 14)
on conflict (slug) do nothing;

insert into public.system_settings (key, value, description)
values
  ('ai_settings', '{"enabled": true, "default_difficulty_strategy": "adaptive", "max_recommendations_per_day": 5, "require_video_first": true}'::jsonb, 'Non-secret AI Mentor behavior settings. Provider API keys remain in server env vars.'),
  ('verification_settings', '{"codeforces_auto_verify": true, "leetcode_auto_verify": false, "allow_manual_proof_fallback": true}'::jsonb, 'Problem verification rules per platform.'),
  ('platform_settings', '{"require_admin_approval": true, "maintenance_mode": false, "default_daily_goal": 2}'::jsonb, 'Global platform policies.')
on conflict (key) do nothing;
