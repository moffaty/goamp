import { describe, it, expect, afterEach } from "vitest"
import { genreName } from "./genres"
import { setLang } from "./index"

describe("genreName", () => {
  afterEach(() => setLang("en"))

  it("keeps the tag in English", () => {
    setLang("en")
    expect(genreName("Trip-Hop")).toBe("Trip-Hop")
  })

  it("names common genres in Russian and leaves unknown tags as they are", () => {
    setLang("ru")
    expect(genreName("Electronic")).toBe("Электроника")
    expect(genreName(" trip-hop ")).toBe("Трип-хоп")
    expect(genreName("Vaporwave")).toBe("Vaporwave")
  })
})
