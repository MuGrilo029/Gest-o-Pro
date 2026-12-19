// Painel somente leitura: lê alerts.json (gerado pela rotina de monitoramento). Sem dados pessoais.
(function () {
  var atualizado = document.getElementById('atualizado');
  var regra = document.getElementById('regra');
  var conteudo = document.getElementById('conteudo');

  function escapar(texto) {
    var d = document.createElement('div');
    d.textContent = String(texto);
    return d.innerHTML;
  }

  fetch('alerts.json', { cache: 'no-store' })
    .then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    })
    .then(function (dados) {
      atualizado.textContent = 'Última leitura: ' + escapar(dados.gerado_em) + ' · janela: ' + escapar(dados.janela);
      regra.textContent = 'Alerta quando houver mais de ' + escapar(dados.limite_por_hora) + ' erros de execução por hora. Total de erros lidos: ' + escapar(dados.total_erros) + '.';
      if (!dados.alertas || dados.alertas.length === 0) {
        conteudo.innerHTML = '<p class="vazio">Nenhum alerta. Nenhum erro acima do limite na última leitura.</p>';
        return;
      }
      var linhas = dados.alertas.map(function (a) {
        return '<tr><td>' + escapar(a.horario) + '</td><td class="alerta">' + escapar(a.tipo) + '</td><td>' + escapar(a.quantidade) + '</td></tr>';
      }).join('');
      conteudo.innerHTML = '<table><thead><tr><th>Horário</th><th>Tipo</th><th>Quantidade</th></tr></thead><tbody>' + linhas + '</tbody></table>';
    })
    .catch(function (e) {
      atualizado.textContent = 'Não foi possível ler os alertas (' + escapar(e.message) + ').';
    });
})();
