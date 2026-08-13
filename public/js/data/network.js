// São Paulo rail network — Metrô + CPTM/ViaMobilidade.
// Coordinates are kilometres from Praça da Sé (x = east, y = north); they are
// approximations of the real geography, good enough for a schematic that reads
// like the real map. Stations shared between lines are merged by name.

// name -> [x, y] in km from Sé
const C = {
  // ---- Linha 1-Azul -------------------------------------------------------
  'Tucuruvi': [1.0, 10.8],
  'Parada Inglesa': [1.0, 10.0],
  'Jardim São Paulo-Ayrosa Galvão': [1.0, 9.0],
  'Santana': [0.9, 7.8],
  'Carandiru': [0.9, 6.9],
  'Portuguesa-Tietê': [0.9, 5.9],
  'Armênia': [0.8, 4.3],
  'Tiradentes': [0.6, 3.0],
  'Luz': [0.30, 1.40],
  'São Bento': [0.10, 0.70],
  'Sé': [0.0, 0.0],
  'Japão-Liberdade': [0.10, -0.70],
  'São Joaquim': [0.10, -1.60],
  'Vergueiro': [0.0, -2.40],
  'Paraíso': [-0.20, -3.20],
  'Ana Rosa': [-0.20, -4.00],
  'Vila Mariana': [-0.30, -4.90],
  'Santa Cruz': [-0.40, -5.80],
  'Praça da Árvore': [-0.50, -6.70],
  'Saúde': [-0.50, -7.60],
  'São Judas': [-0.60, -8.50],
  'Conceição': [-0.60, -9.40],
  'Jabaquara': [-0.70, -10.30],

  // ---- Linha 2-Verde ------------------------------------------------------
  'Vila Madalena': [-5.40, -1.50],
  'Sumaré': [-4.60, -1.70],
  'Clínicas': [-3.70, -2.00],
  'Consolação': [-2.60, -2.20],
  'Trianon-Masp': [-2.00, -2.50],
  'Brigadeiro': [-1.30, -2.80],
  'Chácara Klabin': [0.60, -5.10],
  'Santos-Imigrantes': [1.40, -5.60],
  'Alto do Ipiranga': [2.20, -5.90],
  'Sacomã': [3.10, -6.20],
  'Tamanduateí': [3.40, -5.20],
  'Vila Prudente': [4.30, -4.60],

  // ---- Linha 3-Vermelha ---------------------------------------------------
  'Palmeiras-Barra Funda': [-3.20, 1.60],
  'Marechal Deodoro': [-2.20, 1.00],
  'Santa Cecília': [-1.60, 0.90],
  'República': [-0.90, 0.60],
  'Anhangabaú': [-0.50, 0.20],
  'Pedro II': [0.80, 0.10],
  'Brás': [2.00, 0.60],
  'Bresser-Mooca': [2.90, 0.30],
  'Belém': [3.80, 0.50],
  'Tatuapé': [4.90, 0.90],
  'Carrão-Assaí Atacadista': [5.90, 0.90],
  'Penha': [6.90, 1.00],
  'Vila Matilde': [7.90, 1.00],
  'Guilhermina-Esperança': [8.80, 1.00],
  'Patriarca-Vila Ré': [9.70, 1.00],
  'Artur Alvim': [10.60, 1.00],
  'Corinthians-Itaquera': [11.80, 0.90],

  // ---- Linha 4-Amarela ----------------------------------------------------
  'Vila Sônia-Profa. Elisabeth Tenreiro': [-9.00, -4.20],
  'São Paulo-Morumbi': [-8.20, -3.90],
  'Butantã': [-7.30, -3.50],
  'Pinheiros': [-5.90, -3.20],
  'Faria Lima': [-5.20, -2.90],
  'Fradique Coutinho': [-4.60, -2.70],
  'Oscar Freire': [-3.60, -2.50],
  'Paulista': [-2.75, -2.05],
  'Higienópolis-Mackenzie': [-1.90, -0.70],

  // ---- Linha 5-Lilás ------------------------------------------------------
  'Capão Redondo': [-10.00, -9.60],
  'Campo Limpo': [-9.20, -9.20],
  'Vila das Belezas': [-8.50, -9.40],
  'Giovanni Gronchi': [-7.60, -9.60],
  'Santo Amaro': [-5.40, -10.40],
  'Largo Treze': [-5.00, -10.00],
  'Adolfo Pinheiro': [-4.80, -9.50],
  'Alto da Boa Vista': [-4.60, -9.00],
  'Borba Gato': [-4.30, -8.50],
  'Brooklin': [-4.00, -8.00],
  'Campo Belo': [-3.40, -7.60],
  'Eucaliptos': [-2.80, -7.20],
  'Moema': [-2.20, -6.80],
  'AACD-Servidor': [-1.60, -6.40],
  'Hospital São Paulo': [-1.00, -6.10],

  // ---- Linha 15-Prata (monotrilho) ---------------------------------------
  'Oratório': [5.00, -4.90],
  'São Lucas': [5.60, -5.30],
  'Camilo Haddad': [6.00, -5.60],
  'Vila Tolstói': [6.40, -5.90],
  'Vila União': [6.80, -6.20],
  'Jardim Planalto': [7.20, -6.40],
  'Sapopemba': [7.70, -6.60],
  'Fazenda da Juta': [8.20, -6.80],
  'São Mateus': [8.90, -6.90],
  'Jardim Colonial': [9.50, -7.20],

  // ---- Linha 7-Rubi -------------------------------------------------------
  'Água Branca': [-4.30, 1.90],
  'Lapa': [-5.60, 2.30],
  'Piqueri': [-6.60, 2.90],
  'Pirituba': [-7.60, 3.60],
  'Vila Clarice': [-8.20, 4.30],
  'Jaraguá': [-9.00, 5.40],
  'Vila Aurora': [-9.60, 6.30],
  'Perus': [-10.60, 7.60],
  'Caieiras': [-11.60, 10.40],
  'Franco da Rocha': [-12.40, 14.00],
  'Baltazar Fidélis': [-12.80, 15.40],
  'Francisco Morato': [-13.40, 17.00],
  'Botujuru': [-14.60, 19.40],
  'Campo Limpo Paulista': [-15.40, 21.50],
  'Várzea Paulista': [-16.60, 24.50],
  'Jundiaí': [-17.80, 27.50],

  // ---- Linha 8-Diamante ---------------------------------------------------
  'Júlio Prestes': [-0.10, 1.55],
  'Domingos de Moraes': [-6.40, 1.90],
  'Imperatriz Leopoldina': [-7.20, 1.60],
  'Presidente Altino': [-9.60, 0.40],
  'Osasco': [-11.00, 1.60],
  'Comandante Sampaio': [-11.90, 1.80],
  'Quitaúna': [-12.90, 2.10],
  'General Miguel Costa': [-13.80, 2.30],
  'Carapicuíba': [-14.80, 2.50],
  'Santa Terezinha': [-15.70, 2.70],
  'Antônio João': [-16.60, 3.00],
  'Barueri': [-17.60, 3.20],
  'Jardim Belval': [-18.50, 3.50],
  'Jardim Silveira': [-19.30, 3.80],
  'Jandira': [-20.40, 4.00],
  'Sagrado Coração': [-21.40, 4.20],
  'Engenheiro Cardoso': [-22.30, 4.40],
  'Itapevi': [-23.40, 4.60],
  'Amador Bueno': [-27.00, 3.50],

  // ---- Linha 9-Esmeralda --------------------------------------------------
  'Ceasa': [-8.60, -0.60],
  'Villa-Lobos-Jaguaré': [-7.90, -1.40],
  'Cidade Universitária': [-7.20, -2.30],
  'Hebraica-Rebouças': [-5.20, -4.00],
  'Cidade Jardim': [-5.00, -5.00],
  'Vila Olímpia': [-4.80, -6.30],
  'Berrini': [-4.90, -7.10],
  'Morumbi': [-5.10, -7.90],
  'Granja Julieta': [-5.30, -8.70],
  'João Dias': [-5.50, -9.50],
  'Socorro': [-5.00, -11.40],
  'Jurubatuba': [-4.70, -12.50],
  'Autódromo': [-4.60, -14.20],
  'Primavera-Interlagos': [-4.50, -15.40],
  'Grajaú': [-3.70, -17.00],
  'Mendes-Vila Natal': [-3.30, -18.20],
  'Varginha': [-3.00, -19.20],

  // ---- Linha 10-Turquesa --------------------------------------------------
  'Juventus-Mooca': [2.60, -0.70],
  'Ipiranga': [3.20, -3.40],
  'São Caetano do Sul-Prefeito Walter Braido': [4.00, -7.00],
  'Utinga': [4.40, -8.40],
  'Prefeito Saladino': [4.80, -9.40],
  'Santo André': [5.20, -10.40],
  'Capuava': [6.40, -11.00],
  'Mauá': [7.60, -11.60],
  'Guapituba': [8.60, -12.40],
  'Ribeirão Pires': [10.60, -13.60],
  'Rio Grande da Serra': [12.20, -14.60],

  // ---- Linha 11-Coral -----------------------------------------------------
  'Dom Bosco': [12.80, 1.10],
  'José Bonifácio': [13.60, 1.40],
  'Guaianases': [15.00, 1.80],
  'Antônio Gianetti Neto': [16.20, 2.20],
  'Ferraz de Vasconcelos': [17.60, 2.60],
  'Poá': [19.40, 2.80],
  'Calmon Viana': [20.80, 3.00],
  'Suzano': [23.00, 2.80],
  'Jundiapeba': [26.00, 3.40],
  'Braz Cubas': [29.00, 4.20],
  'Mogi das Cruzes': [31.50, 5.00],
  'Estudantes': [32.80, 5.40],

  // ---- Linha 12-Safira ----------------------------------------------------
  'Engenheiro Goulart': [7.40, 4.00],
  'USP Leste': [8.20, 4.60],
  'Comendador Ermelino': [9.20, 5.00],
  'São Miguel Paulista': [10.60, 5.40],
  'Jardim Helena-Vila Mara': [11.80, 5.80],
  'Itaim Paulista': [13.00, 6.20],
  'Jardim Romano': [14.00, 6.60],
  'Engenheiro Manoel Feio': [15.20, 6.60],
  'Itaquaquecetuba': [16.80, 6.40],
  'Aracaré': [18.60, 5.40],

  // ---- Linha 13-Jade ------------------------------------------------------
  'Guarulhos-Cecília Ribeiro': [9.00, 6.80],
  'Aeroporto-Guarulhos': [10.60, 9.00],
};

// Rolling stock archetypes.
// `minSep` is the signalling headway: the shortest interval two trains may
// arrive at the same platform. It caps a line's throughput no matter how many
// trains the dispatcher throws at it.
const STOCK = {
  metro:    { cruise: 48, carCap: 210, minCars: 4, maxCars: 8, leasePerCarDay: 2000, dwellBase: 0.38, minSep: 1.05 },
  monorail: { cruise: 38, carCap: 110, minCars: 4, maxCars: 8, leasePerCarDay: 1500, dwellBase: 0.33, minSep: 1.15 },
  cptm:     { cruise: 62, carCap: 240, minCars: 4, maxCars: 8, leasePerCarDay: 2200, dwellBase: 0.50, minSep: 1.70 },
};

export const LINES = [
  {
    id: 'L1', num: '1', name: 'Azul', operator: 'Metrô', kind: 'metro', color: '#0B4EA2',
    fleet: 54, cars: 6, firstTrain: 4.67, lastTrain: 24.5,
    stations: ['Tucuruvi', 'Parada Inglesa', 'Jardim São Paulo-Ayrosa Galvão', 'Santana', 'Carandiru',
      'Portuguesa-Tietê', 'Armênia', 'Tiradentes', 'Luz', 'São Bento', 'Sé', 'Japão-Liberdade',
      'São Joaquim', 'Vergueiro', 'Paraíso', 'Ana Rosa', 'Vila Mariana', 'Santa Cruz',
      'Praça da Árvore', 'Saúde', 'São Judas', 'Conceição', 'Jabaquara'],
  },
  {
    id: 'L2', num: '2', name: 'Verde', operator: 'Metrô', kind: 'metro', color: '#00795C',
    fleet: 30, cars: 6, firstTrain: 4.67, lastTrain: 24.5,
    stations: ['Vila Madalena', 'Sumaré', 'Clínicas', 'Consolação', 'Trianon-Masp', 'Brigadeiro',
      'Paraíso', 'Ana Rosa', 'Chácara Klabin', 'Santos-Imigrantes', 'Alto do Ipiranga', 'Sacomã',
      'Tamanduateí', 'Vila Prudente'],
  },
  {
    id: 'L3', num: '3', name: 'Vermelha', operator: 'Metrô', kind: 'metro', color: '#E4373A',
    fleet: 52, cars: 6, firstTrain: 4.67, lastTrain: 24.5,
    stations: ['Palmeiras-Barra Funda', 'Marechal Deodoro', 'Santa Cecília', 'República', 'Anhangabaú',
      'Sé', 'Pedro II', 'Brás', 'Bresser-Mooca', 'Belém', 'Tatuapé', 'Carrão-Assaí Atacadista',
      'Penha', 'Vila Matilde', 'Guilhermina-Esperança', 'Patriarca-Vila Ré', 'Artur Alvim',
      'Corinthians-Itaquera'],
  },
  {
    id: 'L4', num: '4', name: 'Amarela', operator: 'ViaMobilidade', kind: 'metro', color: '#F5C516',
    fleet: 29, cars: 6, firstTrain: 4.5, lastTrain: 24.5,
    stations: ['Vila Sônia-Profa. Elisabeth Tenreiro', 'São Paulo-Morumbi', 'Butantã', 'Pinheiros',
      'Faria Lima', 'Fradique Coutinho', 'Oscar Freire', 'Paulista',
      'Higienópolis-Mackenzie', 'República', 'Luz'],
  },
  {
    id: 'L5', num: '5', name: 'Lilás', operator: 'ViaMobilidade', kind: 'metro', color: '#8E4C9E',
    fleet: 26, cars: 6, firstTrain: 4.67, lastTrain: 24.5,
    stations: ['Capão Redondo', 'Campo Limpo', 'Vila das Belezas', 'Giovanni Gronchi', 'Santo Amaro',
      'Largo Treze', 'Adolfo Pinheiro', 'Alto da Boa Vista', 'Borba Gato', 'Brooklin', 'Campo Belo',
      'Eucaliptos', 'Moema', 'AACD-Servidor', 'Hospital São Paulo', 'Santa Cruz', 'Chácara Klabin'],
  },
  {
    id: 'L15', num: '15', name: 'Prata', operator: 'Metrô', kind: 'monorail', color: '#7E858B',
    fleet: 24, cars: 7, firstTrain: 5.0, lastTrain: 24.0,
    stations: ['Vila Prudente', 'Oratório', 'São Lucas', 'Camilo Haddad', 'Vila Tolstói', 'Vila União',
      'Jardim Planalto', 'Sapopemba', 'Fazenda da Juta', 'São Mateus', 'Jardim Colonial'],
  },
  {
    id: 'L7', num: '7', name: 'Rubi', operator: 'CPTM', kind: 'cptm', color: '#A6455D',
    fleet: 26, cars: 8, firstTrain: 4.0, lastTrain: 24.0,
    stations: ['Luz', 'Palmeiras-Barra Funda', 'Água Branca', 'Lapa', 'Piqueri', 'Pirituba',
      'Vila Clarice', 'Jaraguá', 'Vila Aurora', 'Perus', 'Caieiras', 'Franco da Rocha',
      'Baltazar Fidélis', 'Francisco Morato', 'Botujuru', 'Campo Limpo Paulista', 'Várzea Paulista',
      'Jundiaí'],
  },
  {
    id: 'L8', num: '8', name: 'Diamante', operator: 'ViaMobilidade', kind: 'cptm', color: '#9CA6AE',
    fleet: 36, cars: 8, firstTrain: 4.0, lastTrain: 24.0,
    stations: ['Júlio Prestes', 'Palmeiras-Barra Funda', 'Lapa', 'Domingos de Moraes',
      'Imperatriz Leopoldina', 'Presidente Altino', 'Osasco', 'Comandante Sampaio', 'Quitaúna',
      'General Miguel Costa', 'Carapicuíba', 'Santa Terezinha', 'Antônio João', 'Barueri',
      'Jardim Belval', 'Jardim Silveira', 'Jandira', 'Sagrado Coração', 'Engenheiro Cardoso',
      'Itapevi', 'Amador Bueno'],
  },
  {
    id: 'L9', num: '9', name: 'Esmeralda', operator: 'ViaMobilidade', kind: 'cptm', color: '#00A98F',
    fleet: 40, cars: 8, firstTrain: 4.0, lastTrain: 24.0,
    stations: ['Osasco', 'Presidente Altino', 'Ceasa', 'Villa-Lobos-Jaguaré', 'Cidade Universitária',
      'Pinheiros', 'Hebraica-Rebouças', 'Cidade Jardim', 'Vila Olímpia', 'Berrini', 'Morumbi',
      'Granja Julieta', 'João Dias', 'Santo Amaro', 'Socorro', 'Jurubatuba', 'Autódromo',
      'Primavera-Interlagos', 'Grajaú', 'Mendes-Vila Natal', 'Varginha'],
  },
  {
    id: 'L10', num: '10', name: 'Turquesa', operator: 'CPTM', kind: 'cptm', color: '#12A5B5',
    fleet: 24, cars: 8, firstTrain: 4.0, lastTrain: 24.0,
    stations: ['Brás', 'Juventus-Mooca', 'Ipiranga', 'Tamanduateí',
      'São Caetano do Sul-Prefeito Walter Braido', 'Utinga', 'Prefeito Saladino', 'Santo André',
      'Capuava', 'Mauá', 'Guapituba', 'Ribeirão Pires', 'Rio Grande da Serra'],
  },
  {
    id: 'L11', num: '11', name: 'Coral', operator: 'CPTM', kind: 'cptm', color: '#F26649',
    fleet: 34, cars: 8, firstTrain: 4.0, lastTrain: 24.0,
    stations: ['Luz', 'Brás', 'Tatuapé', 'Corinthians-Itaquera', 'Dom Bosco', 'José Bonifácio',
      'Guaianases', 'Antônio Gianetti Neto', 'Ferraz de Vasconcelos', 'Poá', 'Calmon Viana',
      'Suzano', 'Jundiapeba', 'Braz Cubas', 'Mogi das Cruzes', 'Estudantes'],
  },
  {
    id: 'L12', num: '12', name: 'Safira', operator: 'CPTM', kind: 'cptm', color: '#1B3F92',
    fleet: 24, cars: 8, firstTrain: 4.0, lastTrain: 24.0,
    stations: ['Brás', 'Tatuapé', 'Engenheiro Goulart', 'USP Leste', 'Comendador Ermelino',
      'São Miguel Paulista', 'Jardim Helena-Vila Mara', 'Itaim Paulista', 'Jardim Romano',
      'Engenheiro Manoel Feio', 'Itaquaquecetuba', 'Aracaré', 'Calmon Viana'],
  },
  {
    id: 'L13', num: '13', name: 'Jade', operator: 'CPTM', kind: 'cptm', color: '#3EA75B',
    fleet: 9, cars: 6, firstTrain: 4.0, lastTrain: 24.0,
    stations: ['Engenheiro Goulart', 'Guarulhos-Cecília Ribeiro', 'Aeroporto-Guarulhos'],
  },
];

/**
 * Where each line stables its stock overnight. Trains are not conjured into
 * service and do not evaporate out of it: they are pulled out of one of these
 * yards before the first train and put away again after the last.
 *
 * The Metrô yards are the real ones — Jabaquara (L1), Tamanduateí (L2), Itaquera
 * and Belém (L3), Vila Sônia (L4), Capão Redondo (L5) and Oratório (L15).
 * Presidente Altino (L8/L9), the north yard at Francisco Morato (L7) and the
 * yard alongside Calmon Viana (L11/L12) are likewise real. The two remaining
 * CPTM entries are placements rather than citations: Linha 10 stables at its
 * Rio Grande da Serra end and Linha 13 at Engenheiro Goulart, where it meets
 * Linha 12. Only one yard per line is modelled, so Linha 3 uses Itaquera.
 */
export const DEPOTS = {
  L1: { name: 'Pátio Jabaquara', station: 'Jabaquara' },
  L2: { name: 'Pátio Tamanduateí', station: 'Tamanduateí' },
  L3: { name: 'Pátio Itaquera', station: 'Corinthians-Itaquera' },
  L4: { name: 'Pátio Vila Sônia', station: 'Vila Sônia-Profa. Elisabeth Tenreiro' },
  L5: { name: 'Pátio Capão Redondo', station: 'Capão Redondo' },
  L15: { name: 'Pátio Oratório', station: 'Oratório' },
  L7: { name: 'Pátio Francisco Morato', station: 'Francisco Morato' },
  L8: { name: 'Pátio Presidente Altino', station: 'Presidente Altino' },
  L9: { name: 'Pátio Presidente Altino', station: 'Presidente Altino' },
  L10: { name: 'Pátio Rio Grande da Serra', station: 'Rio Grande da Serra' },
  L11: { name: 'Pátio Calmon Viana', station: 'Calmon Viana' },
  L12: { name: 'Pátio Calmon Viana', station: 'Calmon Viana' },
  L13: { name: 'Pátio Engenheiro Goulart', station: 'Engenheiro Goulart' },
};

/**
 * Stations with different names that are one complex on the ground, joined
 * inside the paid area so the transfer is free.
 *
 * Paulista (Linha 4-Amarela) and Consolação (Linha 2-Verde) are linked by an
 * underground passage with moving walkways. They were deliberately given
 * different names — they front different cross streets, and one name for both
 * would have made them harder to find — but a passenger entering either reaches
 * the other line on foot without leaving the system. Paulista carried the
 * suffix "Pernambucanas" under a naming-rights deal from April 2023 until that
 * contract was wound up early in the first half of 2026, and the signage has
 * gone back to the original name.
 */
export const FOOT_LINKS = [
  ['Consolação', 'Paulista', 3.0],
  ['Luz', 'Júlio Prestes', 4.5],
];

// Job / residence weighting overrides. [production, attraction]; defaults are
// derived from distance to the centre. Production ≈ where trips start in the
// morning, attraction ≈ where they end.
const WEIGHTS = {
  'Sé': [3, 26], 'São Bento': [2, 24], 'República': [3, 24], 'Anhangabaú': [2, 20],
  'Luz': [4, 20], 'Paulista': [3, 30], 'Consolação': [4, 28],
  'Trianon-Masp': [2, 22], 'Brigadeiro': [2, 20], 'Paraíso': [4, 18],
  'Faria Lima': [3, 28], 'Pinheiros': [6, 24], 'Vila Olímpia': [3, 22], 'Berrini': [2, 22],
  'Morumbi': [3, 16], 'Cidade Jardim': [2, 14], 'Hebraica-Rebouças': [3, 12],
  'Butantã': [8, 12], 'Cidade Universitária': [3, 16], 'USP Leste': [2, 9],
  'Vila Madalena': [7, 10], 'Clínicas': [3, 16], 'Higienópolis-Mackenzie': [4, 14],
  'Brás': [7, 16], 'Palmeiras-Barra Funda': [5, 14], 'Santa Cecília': [7, 8],
  'Santana': [11, 9], 'Tucuruvi': [13, 4], 'Jabaquara': [13, 6], 'Santo Amaro': [10, 12],
  'Tatuapé': [11, 11], 'Corinthians-Itaquera': [16, 7], 'Itaim Paulista': [15, 2],
  'São Miguel Paulista': [14, 3], 'Guaianases': [14, 2], 'Grajaú': [16, 2],
  'Capão Redondo': [15, 2], 'Campo Limpo': [12, 2], 'Osasco': [13, 9],
  'Carapicuíba': [12, 3], 'Barueri': [10, 6], 'Itapevi': [10, 2], 'Jandira': [8, 2],
  'Francisco Morato': [12, 1], 'Franco da Rocha': [10, 2], 'Jundiaí': [9, 6],
  'Mogi das Cruzes': [10, 5], 'Suzano': [10, 3], 'Ferraz de Vasconcelos': [10, 2],
  'Itaquaquecetuba': [11, 2], 'Santo André': [9, 8], 'Mauá': [10, 3],
  'São Mateus': [12, 3], 'Sacomã': [10, 4], 'Vila Prudente': [8, 6],
  'Aeroporto-Guarulhos': [3, 7], 'Varginha': [11, 1], 'Amador Bueno': [4, 1],
  'Estudantes': [6, 1], 'Rio Grande da Serra': [7, 1], 'Jardim Colonial': [9, 1],
  'Vila Sônia-Profa. Elisabeth Tenreiro': [9, 5], 'Tamanduateí': [5, 8],
  'Ipiranga': [7, 6], 'Chácara Klabin': [4, 9], 'Ana Rosa': [5, 10],
};

// Segments prone to flooding when a storm hits (identified by station pair).
export const FLOOD_SEGMENTS = [
  ['L10', 'Brás', 'Juventus-Mooca'],
  ['L10', 'Ipiranga', 'Tamanduateí'],
  ['L12', 'Tatuapé', 'Engenheiro Goulart'],
  ['L11', 'Poá', 'Calmon Viana'],
  ['L9', 'Cidade Universitária', 'Pinheiros'],
  ['L9', 'Socorro', 'Jurubatuba'],
  ['L7', 'Água Branca', 'Lapa'],
  ['L8', 'Presidente Altino', 'Osasco'],
  ['L13', 'Engenheiro Goulart', 'Guarulhos-Cecília Ribeiro'],
];

// Venues that generate event surges, mapped to the stations that absorb them.
export const VENUES = {
  'Neo Química Arena': { stations: ['Corinthians-Itaquera'], capacity: 47000, club: 'Corinthians' },
  'Allianz Parque': { stations: ['Palmeiras-Barra Funda', 'Água Branca'], capacity: 43000, club: 'Palmeiras' },
  'MorumBIS': { stations: ['São Paulo-Morumbi', 'Morumbi', 'Butantã'], capacity: 66000, club: 'São Paulo' },
  'Canindé': { stations: ['Portuguesa-Tietê'], capacity: 20000, club: 'Portuguesa' },
  'Autódromo de Interlagos': { stations: ['Autódromo', 'Primavera-Interlagos'], capacity: 60000, club: null },
  'Anhembi': { stations: ['Portuguesa-Tietê'], capacity: 30000, club: null },
};

function dist2(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }

// Build the merged station list + per-line index arrays.
export function buildNetwork() {
  const stations = [];
  const byName = new Map();

  function station(name) {
    let s = byName.get(name);
    if (s) return s;
    const c = C[name];
    if (!c) throw new Error('Missing coordinates for station: ' + name);
    const d = Math.hypot(c[0], c[1]);
    const w = WEIGHTS[name];
    s = {
      idx: stations.length, name, x: c[0], y: c[1], distCentre: d,
      // Default gravity weights: jobs concentrate downtown, residents spread out.
      prod: w ? w[0] : 3 + 9 * Math.min(1, d / 13),
      attr: w ? w[1] : 1.5 + 13 * Math.exp(-d / 4.2),
      lines: [],      // line indices serving this station
      nodes: [],      // routing node ids at this station
      q: [],          // per-line [dirA, dirB] platform queues; `w` is the
                      // headcount waiting, summed over each agent's own weight
      waiting: 0,
      boarded: 0, alighted: 0, abandoned: 0,
      surge: 0,       // extra generation from a live event
      surgeAttract: 0,
    };
    stations.push(s);
    byName.set(name, s);
    return s;
  }

  const lines = LINES.map((def, li) => {
    const stops = def.stations.map(station);
    stops[0].terminus = true;
    stops[stops.length - 1].terminus = true;
    // One FIFO per direction, per line, per station (head-pointer queues).
    stops.forEach((s) => { s.lines.push(li); s.q.push([{ a: [], h: 0, w: 0 }, { a: [], h: 0, w: 0 }]); });
    const stock = STOCK[def.kind];
    // Inter-station geometry: real-world km inflated slightly for track sinuosity.
    const segKm = [];
    const segMin = [];
    for (let i = 0; i < stops.length - 1; i++) {
      const km = dist2([stops[i].x, stops[i].y], [stops[i + 1].x, stops[i + 1].y]) * 1.12;
      segKm.push(km);
      segMin.push(0.42 + (km / stock.cruise) * 60);
    }
    const lengthKm = segKm.reduce((a, b) => a + b, 0);
    return {
      ...def, li, stops, segKm, segMin, lengthKm, stock,
      turnaroundMin: def.kind === 'cptm' ? 5 : 3.5,
    };
  });

  return { stations, lines, byName };
}

export { STOCK };
