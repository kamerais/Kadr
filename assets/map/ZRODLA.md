# Dane mapy podróży

Mapa jest rysowana lokalnie z plików w tym folderze – bez kafelków, serwera ani klucza API, więc działa offline
i nie obciąża niczyich serwerów.

| Plik | Zawartość | Źródło | Licencja |
|---|---|---|---|
| `world.json` | kontury państw (1:50 mln), duże jeziora | [Natural Earth](https://www.naturalearthdata.com) `ne_50m_admin_0_countries`, `ne_50m_lakes` | domena publiczna |
| `cities.json` | ~7300 miast z nazwami po polsku | Natural Earth `ne_10m_populated_places` | domena publiczna |
| `places.tsv` | ~82 000 miejscowości od 2000 mieszkańców | [GeoNames](https://www.geonames.org) (przez pakiet npm `all-the-cities`) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) |

GeoNames wymaga podania źródła – robi to ten plik i README. Na samym filmie podpis nie jest potrzebny
(dane służą tylko do znalezienia współrzędnych miejscowości).

Format `world.json`: współrzędne ×100 (0,01°), pierścienie zapisane różnicowo `[x0, y0, dx1, dy1, …]`.
