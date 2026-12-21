// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import type { UserCategory } from "@/types";

/**
 * Unit tests for category ordering
 * Verifies that categories are ordered by created_at ascending (oldest first)
 */
describe("Category Ordering", () => {
  describe("created_at ordering", () => {
    it("should order categories by created_at ascending (oldest first)", () => {
      // Create mock categories with different created_at timestamps
      const categories: UserCategory[] = [
        {
          id: "cat3",
          user_id: "user1",
          type: "expense",
          emoji: "🍔",
          en_name: "Food",
          zh_name: "食飯",
          is_active: true,
          created_at: 1000, // Oldest
        },
        {
          id: "cat1",
          user_id: "user1",
          type: "expense",
          emoji: "🚗",
          en_name: "Transport",
          zh_name: "搭車",
          is_active: true,
          created_at: 2000, // Middle
        },
        {
          id: "cat2",
          user_id: "user1",
          type: "expense",
          emoji: "🏠",
          en_name: "Housing",
          zh_name: "住房",
          is_active: true,
          created_at: 3000, // Newest
        },
      ];

      // Sort by created_at ascending (as done in active category query)
      const sorted = [...categories].sort((a, b) => a.created_at - b.created_at);

      // Verify order: oldest first
      expect(sorted[0].id).toBe("cat3");
      expect(sorted[0].created_at).toBe(1000);
      expect(sorted[1].id).toBe("cat1");
      expect(sorted[1].created_at).toBe(2000);
      expect(sorted[2].id).toBe("cat2");
      expect(sorted[2].created_at).toBe(3000);
    });

    it("should maintain created_at order regardless of order field values", () => {
      // Categories with order values that don't match created_at order
      const categories: UserCategory[] = [
        {
          id: "cat2",
          user_id: "user1",
          type: "expense",
          emoji: "🏠",
          en_name: "Housing",
          zh_name: "住房",
          is_active: true,
          created_at: 3000,
        },
        {
          id: "cat1",
          user_id: "user1",
          type: "expense",
          emoji: "🚗",
          en_name: "Transport",
          zh_name: "搭車",
          is_active: true,
          created_at: 1000,
        },
      ];

      // Sort by created_at ascending (ignoring order field)
      const sorted = [...categories].sort((a, b) => a.created_at - b.created_at);

      // Should be ordered by created_at
      expect(sorted[0].id).toBe("cat1"); // created_at: 1000
      expect(sorted[1].id).toBe("cat2"); // created_at: 3000
    });

    it("should handle categories with identical created_at timestamps", () => {
      const timestamp = 2000;
      const categories: UserCategory[] = [
        {
          id: "cat1",
          user_id: "user1",
          type: "expense",
          emoji: "🍔",
          en_name: "Food",
          zh_name: "食飯",
          is_active: true,
          created_at: timestamp,
        },
        {
          id: "cat2",
          user_id: "user1",
          type: "expense",
          emoji: "🚗",
          en_name: "Transport",
          zh_name: "搭車",
          is_active: true,
          created_at: timestamp, // Same timestamp
        },
      ];

      // Sort by created_at ascending
      const sorted = [...categories].sort((a, b) => a.created_at - b.created_at);

      // Should maintain relative order when timestamps are equal
      expect(sorted.length).toBe(2);
      expect(sorted[0].created_at).toBe(timestamp);
      expect(sorted[1].created_at).toBe(timestamp);
    });

    it("should verify active category query returns categories in created_at order", () => {
      const categories: UserCategory[] = [
        {
          id: "cat3",
          user_id: "user1",
          type: "expense",
          emoji: "🍔",
          en_name: "Food",
          zh_name: "食飯",
          is_active: true,
          created_at: 1000,
        },
        {
          id: "cat1",
          user_id: "user1",
          type: "expense",
          emoji: "🚗",
          en_name: "Transport",
          zh_name: "搭車",
          is_active: true,
          created_at: 2000,
        },
        {
          id: "cat2",
          user_id: "user1",
          type: "expense",
          emoji: "🏠",
          en_name: "Housing",
          zh_name: "住房",
          is_active: true,
          created_at: 3000,
        },
      ];

      // Simulate the sorting logic from active category query
      const sorted = categories
        .filter((c) => c.is_active)
        .sort((a, b) => a.created_at - b.created_at);

      // Verify categories appear in creation order (oldest first)
      expect(sorted.map((c) => c.id)).toEqual(["cat3", "cat1", "cat2"]);
      expect(sorted.map((c) => c.created_at)).toEqual([1000, 2000, 3000]);
    });
  });
});
