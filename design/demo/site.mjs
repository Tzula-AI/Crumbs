const PEOPLE = [['NH', 'Noor Haddad', '@noorhaddad', '#e9c46a'], ['PdW', 'Pim de Wit', '@pimdewit', '#7fc8b2'], ['AM', 'Aiko Mori', '@aikomori', '#c9a3e6']]

export const PARTS = [
  { id: 'follow-button', name: 'Button', kind: 'button' },
  { id: 'follow-card', name: 'Card', kind: 'card' },
  { id: 'post-picture', name: 'Picture', kind: 'picture' },
  { id: 'post-words', name: 'Text', kind: 'text' },
  { id: 'post', name: 'Card', kind: 'card' }
]

export const siteMarkup = (picture) => `
  <header class="chrome"><i></i><i></i><i></i><span class="address">perch.example/home</span></header>
  <div class="page">
    <nav><b>Perch</b><span>Home</span><span>Explore</span><span>Saved</span><span>Profile</span></nav>
    <article id="post">
      <p class="by"><i></i><b>Fenn &amp; Alder</b> @fennandalder</p>
      <p id="post-words">One chair, one lamp and a wall the colour of dried sage.</p>
      <img id="post-picture" src="${picture}" alt="">
    </article>
    <aside id="follow-card">
      <h2>Who to follow</h2>
      ${PEOPLE.map(([initials, name, handle, tone], index) => `<div class="person"><i style="background:${tone}">${initials}</i><p><b>${name}</b><span>${handle}</span></p><button${index ? '' : ' id="follow-button"'}>Follow</button></div>`).join('')}
    </aside>
  </div>`
