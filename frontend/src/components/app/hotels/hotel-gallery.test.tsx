// HotelGallery on P-18 (HTL-02 "a hotel details page showing ... photos").
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { HotelGallery } from "./hotel-gallery";

afterEach(cleanup);

const photos = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `p${i + 1}`, url: `/uploads/hotels/p${i + 1}.jpg` }));

// source: Excel HTL-02 (Mandatory row 37) "showing the hotel profile, photos" - every photo of the hotel, not only the first three
test("a hotel with 5 photos shows all 5", () => {
  render(<HotelGallery hotelName="Nile View Hotel" photos={photos(5)} />);

  const shown = screen.getAllByRole("img").map((img) => [img.getAttribute("alt"), img.getAttribute("src")]);
  expect(shown).toEqual([
    ["Nile View Hotel photo 1", "/uploads/hotels/p1.jpg"],
    ["Nile View Hotel photo 2", "/uploads/hotels/p2.jpg"],
    ["Nile View Hotel photo 3", "/uploads/hotels/p3.jpg"],
    ["Nile View Hotel photo 4", "/uploads/hotels/p4.jpg"],
    ["Nile View Hotel photo 5", "/uploads/hotels/p5.jpg"],
  ]);
});

// source: Excel HTL-02 photos (boundary: one photo)
test("a hotel with 1 photo shows that photo", () => {
  render(<HotelGallery hotelName="Nile View Hotel" photos={photos(1)} />);

  expect(screen.getAllByRole("img").map((img) => img.getAttribute("alt"))).toEqual(["Nile View Hotel photo 1"]);
});

// source: Excel HTL-02 photos (boundary: the first photo after the top three)
test("a hotel with 4 photos shows all 4", () => {
  render(<HotelGallery hotelName="Nile View Hotel" photos={photos(4)} />);

  expect(screen.getAllByRole("img").map((img) => img.getAttribute("alt"))).toEqual(["Nile View Hotel photo 1", "Nile View Hotel photo 2", "Nile View Hotel photo 3", "Nile View Hotel photo 4"]);
});
