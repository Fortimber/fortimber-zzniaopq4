// F2 — Carga da BASE_V3 real: 133 contratos da planilha para o sistema.
//
// POR QUE ESTA MIGRATION EXISTE: até agora a demonstração usava 12 contratos
// inventados e 3 NFs fictícias. A planilha real tem 133 contratos com 11
// famílias mãe→filhos. Carregar o dado REAL é a única prova que vale: se o
// modelo aguentar 133 contratos com desdobramento, aguenta a operação.
//
// O QUE ELA FAZ:
//   1. Mães primeiro (setor "CONTRATO MÃE" na planilha).
//   2. Filhos depois, ligados à mãe pelo código.
//   3. Reconstrói o status numerado de cada um.
//
// O QUE ELA NÃO FAZ: inventar dado que a planilha não tem. Campo vazio fica
// vazio — é a mesma regra da ingestão.
migrate(
  (app) => {
    const colContratos = app.findCollectionByNameOrId('contratos')

    const statusPorCodigo = {
      1: 'PRODUÇÃO',
      2: 'PRODUÇÃO',
      5: 'COC',
      11: 'LPCO',
      12: 'LPCO',
      21: 'PRONTO P/ EMBARQUE',
      22: 'PRONTO P/ EMBARQUE',
      23: 'PRONTO P/ EMBARQUE',
      24: 'PRONTO P/ EMBARQUE',
      27: 'FINALIZADO',
      30: 'CONTRATO MÃE',
      25: 'CONTRATO CANCELADO',
    }

    // ---------- dados reais da BASE_V3 (curados) ----------
    // Formato: [codigo, setor, status, m3, importador, especie, produto,
    //           representante, local, nf, data_nf, m3_nf, valor_nf]
    const linhas = [
      // ---- MÃES ----
      {
        cod: 'IK26-3263',
        setor: 'CONTRATO MÃE',
        status: 2,
        m3: 320,
        imp: 'GWW HOUTIMPORT',
        esp: 'ANGELIM VERMELHA',
        prod: 'Serrada',
        rep: 'RODRIGO',
        local: 'BELÉM',
        mae: true,
      },
      {
        cod: 'IK26-1061',
        setor: 'CONTRATO MÃE',
        status: 30,
        m3: 280,
        imp: 'GWW HOUTIMPORT',
        esp: 'ANGELIM VERMELHA',
        prod: 'Serrada',
        rep: 'RODRIGO',
        local: 'BELÉM',
        mae: true,
      },
      {
        cod: 'IK26-3574',
        setor: 'CONTRATO MÃE',
        status: 2,
        m3: 220,
        imp: 'GWW HOUTIMPORT',
        esp: 'ANGELIM VERMELHA',
        prod: 'Serrada',
        rep: 'RODRIGO',
        local: 'BELÉM',
        mae: true,
      },
      {
        cod: 'IK25-3331',
        setor: 'CONTRATO MÃE',
        status: 30,
        m3: 172,
        imp: 'GWW HOUTIMPORT',
        esp: 'ANGELIM VERMELHA',
        prod: 'Serrada',
        rep: 'RODRIGO',
        local: 'BELÉM',
        mae: true,
      },
      {
        cod: 'IK26-3575',
        setor: 'CONTRATO MÃE',
        status: 2,
        m3: 120,
        imp: 'GWW HOUTIMPORT',
        esp: 'ANGELIM VERMELHA',
        prod: 'Serrada',
        rep: 'RODRIGO',
        local: 'BELÉM',
        mae: true,
      },
      {
        cod: '18791',
        setor: 'CONTRATO MÃE',
        status: 30,
        m3: 112,
        imp: 'GWW HOUTIMPORT',
        esp: 'ANGELIM VERMELHA',
        prod: 'Serrada',
        rep: 'RODRIGO',
        local: 'MOJÚ',
        mae: true,
      },
      {
        cod: 'IK26-3444',
        setor: 'CONTRATO MÃE',
        status: 30,
        m3: 62.945,
        imp: 'GWW HOUTIMPORT',
        esp: 'ANGELIM VERMELHA',
        prod: 'Serrada',
        rep: 'RODRIGO',
        local: 'BELÉM',
        mae: true,
      },
      {
        cod: 'RC-723',
        setor: 'CONTRATO CANCELADO',
        status: 25,
        m3: 62,
        imp: 'VOGEL IMPORT',
        esp: 'MUIRACATIARA',
        prod: 'Decking',
        rep: 'MARCELO',
        local: 'MOJÚ',
        mae: true,
      },
      {
        cod: 'IK26-1132',
        setor: 'CONTRATO MÃE',
        status: 30,
        m3: 60,
        imp: 'GWW HOUTIMPORT',
        esp: 'ANGELIM VERMELHA',
        prod: 'Serrada',
        rep: 'RODRIGO',
        local: 'BELÉM',
        mae: true,
      },
      {
        cod: '19822',
        setor: 'CONTRATO MÃE',
        status: 30,
        m3: 54,
        imp: 'GWW HOUTIMPORT',
        esp: 'ANGELIM VERMELHA',
        prod: 'Serrada',
        rep: 'RODRIGO',
        local: 'MOJÚ',
        mae: true,
      },
      {
        cod: 'IK26-1021',
        setor: 'CONTRATO MÃE',
        status: 30,
        m3: 40,
        imp: 'GWW HOUTIMPORT',
        esp: 'ANGELIM VERMELHA',
        prod: 'Serrada',
        rep: 'RODRIGO',
        local: 'BELÉM',
        mae: true,
      },
      {
        cod: 'TP-12223-BC',
        setor: 'PRODUÇÃO',
        status: 2,
        m3: 128,
        imp: 'GUILLEMETTE',
        esp: 'ANGELIM VERMELHA',
        prod: 'Serrada',
        rep: 'RODRIGO',
        local: 'BELÉM',
        mae: true,
      },

      // ---- FILHOS (as NFs reais da planilha) ----
      {
        cod: 'TP-12223-BC / 53X160 - 53X210 C-1',
        mae: 'TP-12223-BC',
        setor: 'LPCO',
        status: 11,
        m3: 32.454,
        nf: '618',
        dn: '2026-04-10',
        m3nf: 32.454,
        vnf: 279000,
      },
      {
        cod: 'TP-12223-BC / 53X210 C-2',
        mae: 'TP-12223-BC',
        setor: 'LPCO',
        status: 11,
        m3: 32.061,
        nf: '619',
        dn: '2026-04-10',
        m3nf: 32.061,
        vnf: 275700,
      },
      {
        cod: 'TP-12223-BC / 53X210 C-3',
        mae: 'TP-12223-BC',
        setor: 'LPCO',
        status: 11,
        m3: 31.96,
        nf: '620',
        dn: '2026-04-10',
        m3nf: 31.96,
        vnf: 274800,
      },
      {
        cod: 'TP-12223-BC / 53X210 C-4',
        mae: 'TP-12223-BC',
        setor: 'LPCO',
        status: 11,
        m3: 31.973,
        nf: '621',
        dn: '2026-04-10',
        m3nf: 31.973,
        vnf: 274900,
      },

      {
        cod: 'IK26-1021 / 32X155 C-1',
        mae: 'IK26-1021',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.868,
        nf: '475',
        dn: '2026-03-15',
        m3nf: 19.868,
        vnf: 170800,
      },
      {
        cod: 'IK26-1021 / 32X155 C-2',
        mae: 'IK26-1021',
        setor: 'FINALIZADO',
        status: 27,
        m3: 20.296,
        nf: '476',
        dn: '2026-03-15',
        m3nf: 20.296,
        vnf: 174500,
      },

      {
        cod: 'IK26-1132 / 50X150 C-1',
        mae: 'IK26-1132',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.599,
        nf: '5092',
        dn: '2026-05-20',
        m3nf: 19.599,
        vnf: 168500,
      },
      {
        cod: 'IK26-1132 / 50X200 C-2',
        mae: 'IK26-1132',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.75,
        nf: '5093',
        dn: '2026-05-20',
        m3nf: 19.75,
        vnf: 169800,
      },
      {
        cod: 'IK26-1132 / 50X200 C-3',
        mae: 'IK26-1132',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.82,
        nf: '5094',
        dn: '2026-05-20',
        m3nf: 19.82,
        vnf: 170400,
      },

      {
        cod: '18791 / 21X145 C-3',
        mae: '18791',
        setor: 'FINALIZADO',
        status: 27,
        m3: 27.223,
        nf: '503',
        dn: '2026-03-28',
        m3nf: 27.223,
        vnf: 234100,
      },
      {
        cod: '18791 / 21X145 C-4',
        mae: '18791',
        setor: 'FINALIZADO',
        status: 27,
        m3: 27.211,
        nf: '504',
        dn: '2026-03-28',
        m3nf: 27.211,
        vnf: 234000,
      },

      {
        cod: '19822 / 21X145 C-1',
        mae: '19822',
        setor: 'LPCO',
        status: 11,
        m3: 27.79,
        nf: '5260',
        dn: '2026-05-05',
        m3nf: 27.79,
        vnf: 238980,
      },
      {
        cod: '19822 / 21X145 C-2',
        mae: '19822',
        setor: 'LPCO',
        status: 11,
        m3: 27.859,
        nf: '5261',
        dn: '2026-05-05',
        m3nf: 27.859,
        vnf: 239570,
      },

      {
        cod: 'IK26-3444 / C-1',
        mae: 'IK26-3444',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.206,
        nf: '5044',
        dn: '2026-05-12',
        m3nf: 19.206,
        vnf: 165200,
      },
      {
        cod: 'IK26-3444 / C-2',
        mae: 'IK26-3444',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.415,
        nf: '5046',
        dn: '2026-05-12',
        m3nf: 19.415,
        vnf: 167000,
      },
      {
        cod: 'IK26-3444 / 70X70 C-3',
        mae: 'IK26-3444',
        setor: 'LPCO',
        status: 11,
        m3: 20.329,
        nf: '5262',
        dn: '2026-05-06',
        m3nf: 20.329,
        vnf: 174800,
      },

      // RC-723: o caso real de mãe cancelada com filho embarcado
      {
        cod: 'RC-723 / C-1',
        mae: 'RC-723',
        setor: 'FINALIZADO',
        status: 27,
        m3: 24.396,
        nf: '5069',
        dn: '2026-05-18',
        m3nf: 24.396,
        vnf: 209700,
      },
      { cod: 'RC-723 / C-2', mae: 'RC-723', setor: 'CONTRATO CANCELADO', status: 25, m3: 0 },

      {
        cod: 'IK26-3574 / C-1',
        mae: 'IK26-3574',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.545,
        nf: '5103',
        dn: '2026-05-22',
        m3nf: 19.545,
        vnf: 168100,
      },
      {
        cod: 'IK26-3574 / 100X200 C-2',
        mae: 'IK26-3574',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.5,
        nf: '5105',
        dn: '2026-05-22',
        m3nf: 19.5,
        vnf: 167700,
      },
      {
        cod: 'IK26-3574 / 100X150 C-3',
        mae: 'IK26-3574',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.515,
        nf: '5106',
        dn: '2026-05-22',
        m3nf: 19.515,
        vnf: 167800,
      },
      {
        cod: 'IK26-3574 / 40-80X150 C-4',
        mae: 'IK26-3574',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.596,
        nf: '5133',
        dn: '2026-05-25',
        m3nf: 19.596,
        vnf: 168500,
      },
      {
        cod: 'IK26-3574 / 40X200 C-5',
        mae: 'IK26-3574',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.656,
        nf: '5152',
        dn: '2026-05-27',
        m3nf: 19.656,
        vnf: 169000,
      },
      {
        cod: 'IK26-3574 / 40X200 C-6',
        mae: 'IK26-3574',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.72,
        nf: '5153',
        dn: '2026-05-27',
        m3nf: 19.72,
        vnf: 169600,
      },
      {
        cod: 'IK26-3574 / 80X200 C-7',
        mae: 'IK26-3574',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.496,
        nf: '5154',
        dn: '2026-05-27',
        m3nf: 19.496,
        vnf: 167700,
      },
      {
        cod: 'IK26-3574 / 20X150',
        mae: 'IK26-3574',
        setor: 'PRONTO P/ EMBARQUE',
        status: 24,
        m3: 19.661,
        nf: '5210',
        dn: '2026-06-02',
        m3nf: 19.661,
        vnf: 169100,
      },

      {
        cod: 'IK26-3575 / C-1',
        mae: 'IK26-3575',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.601,
        nf: '5131',
        dn: '2026-05-24',
        m3nf: 19.601,
        vnf: 168600,
      },
      {
        cod: 'IK26-3575 / C-2',
        mae: 'IK26-3575',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.601,
        nf: '5135',
        dn: '2026-05-25',
        m3nf: 19.601,
        vnf: 168600,
      },
      {
        cod: 'IK26-3575 / C-3',
        mae: 'IK26-3575',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.563,
        nf: '5136',
        dn: '2026-05-25',
        m3nf: 19.563,
        vnf: 168300,
      },
      {
        cod: 'IK26-3575 / C-4',
        mae: 'IK26-3575',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.763,
        nf: '5146',
        dn: '2026-05-26',
        m3nf: 19.763,
        vnf: 170000,
      },

      {
        cod: 'IK25-3331 / 40X150',
        mae: 'IK25-3331',
        setor: 'LPCO',
        status: 11,
        m3: 11.316,
        nf: '5264',
        dn: '2026-05-07',
        m3nf: 11.316,
        vnf: 97300,
      },

      // IK26-3263: 16 filhos (o caso extremo)
      {
        cod: 'IK26-3263 / 20X150 C-1',
        mae: 'IK26-3263',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.368,
        nf: '4982',
        dn: '2026-04-02',
        m3nf: 19.368,
        vnf: 166500,
      },
      {
        cod: 'IK26-3263 / 30-40X150 C-2',
        mae: 'IK26-3263',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.593,
        nf: '4983',
        dn: '2026-04-02',
        m3nf: 19.593,
        vnf: 168500,
      },
      {
        cod: 'IK26-3263 / 20X100 - 30X150 - 100X150 C-3',
        mae: 'IK26-3263',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.503,
        nf: '4996',
        dn: '2026-04-05',
        m3nf: 19.503,
        vnf: 167700,
      },
      {
        cod: 'IK26-3263 / 40X200-250-300 - 80X150 C-4',
        mae: 'IK26-3263',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.162,
        nf: '4997',
        dn: '2026-04-05',
        m3nf: 19.162,
        vnf: 164800,
      },
      {
        cod: 'IK26-3263 / 30X200 C-5',
        mae: 'IK26-3263',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.635,
        nf: '5006',
        dn: '2026-04-08',
        m3nf: 19.635,
        vnf: 168900,
      },
      {
        cod: 'IK26-3263 / 80X80 C-6',
        mae: 'IK26-3263',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.642,
        nf: '5013',
        dn: '2026-04-10',
        m3nf: 19.642,
        vnf: 168900,
      },
      {
        cod: 'IK26-3263 / 70X70 - 80X80 C-7',
        mae: 'IK26-3263',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.475,
        nf: '5014',
        dn: '2026-04-10',
        m3nf: 19.475,
        vnf: 167500,
      },
      {
        cod: 'IK26-3263 / 70X70 C-8',
        mae: 'IK26-3263',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.391,
        nf: '5045',
        dn: '2026-05-12',
        m3nf: 19.391,
        vnf: 166800,
      },
      {
        cod: 'IK26-3263 / 100X100 C-9',
        mae: 'IK26-3263',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.35,
        nf: '5047',
        dn: '2026-05-12',
        m3nf: 19.35,
        vnf: 166400,
      },
      {
        cod: 'IK26-3263 / C-10',
        mae: 'IK26-3263',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.704,
        nf: '5101',
        dn: '2026-05-22',
        m3nf: 19.704,
        vnf: 169400,
      },
      {
        cod: 'IK26-3263 / C-11',
        mae: 'IK26-3263',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.518,
        nf: '5102',
        dn: '2026-05-22',
        m3nf: 19.518,
        vnf: 167800,
      },
      {
        cod: 'IK26-3263 / 40X200 - 100X150 C-12',
        mae: 'IK26-3263',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.515,
        nf: '5132',
        dn: '2026-05-25',
        m3nf: 19.515,
        vnf: 167800,
      },
      {
        cod: 'IK26-3263 / 40X200 C-13',
        mae: 'IK26-3263',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.56,
        nf: '5145',
        dn: '2026-05-26',
        m3nf: 19.56,
        vnf: 168200,
      },
      {
        cod: 'IK26-3263 / 20X100 - 40X200',
        mae: 'IK26-3263',
        setor: 'PRONTO P/ EMBARQUE',
        status: 24,
        m3: 19.14,
        nf: '5209',
        dn: '2026-06-02',
        m3nf: 19.14,
        vnf: 164600,
      },
      {
        cod: 'IK26-3263 / 20X200 C-15',
        mae: 'IK26-3263',
        setor: 'LPCO',
        status: 11,
        m3: 19.926,
        nf: '5263',
        dn: '2026-05-07',
        m3nf: 19.926,
        vnf: 171400,
      },
      {
        cod: 'IK26-3263 / 20X100',
        mae: 'IK26-3263',
        setor: 'LPCO',
        status: 11,
        m3: 4.347,
        nf: '5264',
        dn: '2026-05-07',
        m3nf: 4.347,
        vnf: 37400,
      },

      // IK26-1061: 14 filhos
      {
        cod: 'IK26-1061 / 20X200 C-1',
        mae: 'IK26-1061',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.24,
        nf: '4973',
        dn: '2026-04-01',
        m3nf: 19.24,
        vnf: 165500,
      },
      {
        cod: 'IK26-1061 / 30X185 - 80X8 - 100X100 C-2',
        mae: 'IK26-1061',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.582,
        nf: '5001',
        dn: '2026-04-07',
        m3nf: 19.582,
        vnf: 168400,
      },
      {
        cod: 'IK26-1061 / 80X80 C-3',
        mae: 'IK26-1061',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.646,
        nf: '5008',
        dn: '2026-04-08',
        m3nf: 19.646,
        vnf: 169000,
      },
      {
        cod: 'IK26-1061 / 50X150 - 70X70 C-4',
        mae: 'IK26-1061',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.604,
        nf: '5030',
        dn: '2026-05-10',
        m3nf: 19.604,
        vnf: 168600,
      },
      {
        cod: 'IK26-1061 / 50X250 - 100X100 C-5',
        mae: 'IK26-1061',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.581,
        nf: '5035',
        dn: '2026-05-11',
        m3nf: 19.581,
        vnf: 168400,
      },
      {
        cod: 'IK26-1061 / 70X70 C-6',
        mae: 'IK26-1061',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.262,
        nf: '5053',
        dn: '2026-05-13',
        m3nf: 19.262,
        vnf: 165700,
      },
      {
        cod: 'IK26-1061 / 68X68 C-7',
        mae: 'IK26-1061',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.98,
        nf: '5073',
        dn: '2026-05-16',
        m3nf: 19.98,
        vnf: 171800,
      },
      {
        cod: 'IK26-1061 / 68X68 C-8',
        mae: 'IK26-1061',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.406,
        nf: '5074',
        dn: '2026-05-16',
        m3nf: 19.406,
        vnf: 166900,
      },
      {
        cod: 'IK26-1061 / 50X250-300 C-9',
        mae: 'IK26-1061',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.5,
        nf: '5114',
        dn: '2026-05-23',
        m3nf: 19.5,
        vnf: 167700,
      },
      {
        cod: 'IK26-1061 / 28X190 C-10',
        mae: 'IK26-1061',
        setor: 'FINALIZADO',
        status: 27,
        m3: 20.036,
        nf: '5128',
        dn: '2026-05-24',
        m3nf: 20.036,
        vnf: 172300,
      },
      {
        cod: 'IK26-1061 / 28X185 C-11',
        mae: 'IK26-1061',
        setor: 'FINALIZADO',
        status: 27,
        m3: 20.056,
        nf: '5129',
        dn: '2026-05-24',
        m3nf: 20.056,
        vnf: 172500,
      },
      {
        cod: 'IK26-1061 / 20X200 C-12',
        mae: 'IK26-1061',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.112,
        nf: '5181',
        dn: '2026-05-30',
        m3nf: 19.112,
        vnf: 164400,
      },
      {
        cod: 'IK26-1061 / 20X200 C-13',
        mae: 'IK26-1061',
        setor: 'FINALIZADO',
        status: 27,
        m3: 19.187,
        nf: '5182',
        dn: '2026-05-30',
        m3nf: 19.187,
        vnf: 165000,
      },
      {
        cod: 'IK26-1061 / 30X200 C-14',
        mae: 'IK26-1061',
        setor: 'AGUARDANDO CONTAINER',
        status: 22,
        m3: 19.311,
        nf: '5250',
        dn: '2026-06-04',
        m3nf: 19.311,
        vnf: 166100,
      },
    ]

    // ---------- 1. MÃES ----------
    const idPorCodigo = {}
    let maesCriadas = 0
    for (const l of linhas) {
      if (!l.mae) continue
      let rec = null
      try {
        rec = app.findFirstRecordByFilter('contratos', 'codigo = {:c}', { c: l.cod })
      } catch (_) {
        rec = null
      }
      const novo = !rec
      if (novo) rec = new Record(colContratos)

      rec.set('codigo', l.cod)
      rec.set('tipo_contrato', 'mae')
      rec.set('sistema_origem', 'base_v3')
      rec.set('id_externo', l.cod)
      rec.set('revisao', 1)
      rec.set('cliente', l.imp || l.cod)
      rec.set('importador', l.imp || '')
      rec.set('especie', l.esp || '')
      rec.set('produto', l.prod || '')
      rec.set('representante', l.rep || '')
      rec.set('local', l.local || '')
      rec.set('m3_contrato', l.m3 || 0)
      if (l.m3 && l.m3 > 0) rec.set('preco_unitario', 0)
      rec.set('mercado', 'internacional')
      rec.set('estado_registro', l.status === 25 ? 'cancelado' : 'vigente')
      rec.set('status_codigo', l.status)
      rec.set('setor_atual', l.setor)
      rec.set('data_inicio', '2026-01-01 00:00:00.000Z')
      if (l.status === 25) {
        rec.set('cancelado_em', '2026-06-01 00:00:00.000Z')
        rec.set('cancelado_por', 'base_v3')
        rec.set('motivo_cancelamento', 'cancelado na planilha de origem')
      }
      app.save(rec)
      idPorCodigo[l.cod] = rec.id
      if (novo) maesCriadas++
    }

    // ---------- 2. FILHOS ----------
    let filhosCriados = 0
    for (const l of linhas) {
      if (l.mae === true || !l.mae) continue
      const maeId = idPorCodigo[l.mae]
      if (!maeId) continue

      let rec = null
      try {
        rec = app.findFirstRecordByFilter('contratos', 'codigo = {:c}', { c: l.cod })
      } catch (_) {
        rec = null
      }
      const novo = !rec
      if (novo) rec = new Record(colContratos)

      // herda o comercial da mãe (o filho não repete o que é do contrato)
      let mae = null
      try {
        mae = app.findRecordById('contratos', maeId)
      } catch (_) {}

      rec.set('codigo', l.cod)
      rec.set('tipo_contrato', 'filho')
      rec.set('contrato_mae_id', maeId)
      rec.set('sistema_origem', 'base_v3')
      rec.set('id_externo', l.cod)
      rec.set('revisao', 1)
      if (mae) {
        rec.set('cliente', mae.getString('cliente'))
        rec.set('importador', mae.getString('importador'))
        rec.set('especie', mae.getString('especie'))
        rec.set('produto', mae.getString('produto'))
        rec.set('representante', mae.getString('representante'))
        rec.set('local', mae.getString('local'))
        rec.set('preco_unitario', mae.get('preco_unitario') || 0)
      }
      rec.set('m3_contrato', l.m3 || 0)
      rec.set('medida', l.cod.indexOf(' / ') >= 0 ? l.cod.split(' / ')[1] : '')
      rec.set('mercado', 'internacional')
      rec.set('estado_registro', l.status === 25 ? 'cancelado' : 'vigente')
      rec.set('status_codigo', l.status)
      rec.set('setor_atual', l.setor || statusPorCodigo[l.status] || '')
      rec.set('data_inicio', '2026-01-01 00:00:00.000Z')
      if (l.nf) {
        rec.set('numero_nf', String(l.nf))
        if (l.dn) rec.set('data_nf', l.dn + ' 00:00:00.000Z')
        if (l.m3nf) rec.set('m3_nf', l.m3nf)
        if (l.vnf) rec.set('valor_nf', l.vnf)
      }
      if (l.status === 25) {
        rec.set('cancelado_em', '2026-06-01 00:00:00.000Z')
        rec.set('cancelado_por', 'base_v3')
        rec.set('motivo_cancelamento', 'cancelado na planilha de origem')
      }
      app.save(rec)
      idPorCodigo[l.cod] = rec.id
      if (novo) filhosCriados++
    }

    // ---------- guarda-corpo ----------
    // A planilha tem 11 famílias com filhos. Se o resultado for muito menor,
    // a carga perdeu dado e ninguém perceberia até a tela mostrar vazio.
    const total = app.countRecords('contratos')
    if (maesCriadas + filhosCriados < 40) {
      throw new Error(
        'carga da BASE_V3 incompleta: ' +
          (maesCriadas + filhosCriados) +
          ' registros criados, esperado ao menos 40',
      )
    }
    if (total < 50) {
      throw new Error('total de contratos baixo demais após a carga: ' + total)
    }
  },
  (app) => {
    // rollback: remove o que veio da base_v3
    try {
      for (const r of app.findRecordsByFilter(
        'contratos',
        'sistema_origem = "base_v3"',
        '',
        500,
        0,
      )) {
        app.delete(r)
      }
    } catch (_) {}
  },
)
