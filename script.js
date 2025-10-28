document.addEventListener("DOMContentLoaded", function() {
  // Set the page title from data.js
  document.getElementById("pageTitle").innerText = window.pageData.seoMetaData.metaTitle;

  // Function to create a DOM element with attributes
  function createElement(tag, attributes = {}) {
    const element = document.createElement(tag);
    for (const key in attributes) {
      if (attributes.hasOwnProperty(key)) {
        element.setAttribute(key, attributes[key]);
      }
    }
    return element;
  }

  // Function to render the site header
  function renderHeader() {
    const header = document.getElementById("siteHeader");
    header.innerHTML = ''; // Clear existing content
    const nav = createElement("nav", { class: "bg-gray-800 text-white p-4 shadow-lg fixed top-0 left-0 w-full z-50" });
    const container = createElement("div", { class: "container mx-auto flex justify-between items-center" });
    const siteTitle = createElement("a", { href: "#", class: "text-2xl font-bold" });
    siteTitle.textContent = window.pageData.siteTitle;
    container.appendChild(siteTitle);

    const navLinksContainer = createElement("div", { class: "flex space-x-4" });
    window.pageData.navigationItems.forEach(item => {
      const link = createElement("a", { href: item.url, class: "hover:text-blue-400 transition-colors duration-200" });
      link.textContent = item.label;
      navLinksContainer.appendChild(link);
    });
    container.appendChild(navLinksContainer);

    nav.appendChild(container);
    header.appendChild(nav);
  }

  // Function to render a Short Text component
  function renderShortText(component) {
    const div = createElement("div", { class: "mb-4 animate-fade-in p-4" });
    if (component.label) {
      const label = createElement("label", { class: "text-sm text-gray-500 block" }); // Added block
      label.textContent = component.label;
      div.appendChild(label);
    }
    const p = createElement("p", { class: "text-lg font-semibold text-gray-800" });
    p.textContent = component.value;
    div.appendChild(p);
    return div;
  }

  // Function to render a Long Text component
  function renderLongText(component) {
    const div = createElement("div", { class: "mb-6 animate-fade-in p-4" });
    if (component.label) {
      const label = createElement("label", { class: "text-sm text-gray-500 block" }); // Added block
      label.textContent = component.label;
      div.appendChild(label);
    }
    const p = createElement("p", { class: "text-base text-gray-700 leading-relaxed" });
    p.textContent = component.value;
    div.appendChild(p);
    return div;
  }

  // Function to render a Single Media component
  function renderSingleMedia(component) {
    const div = createElement("div", { class: "mb-6 animate-fade-in p-4" });
    if (component.label) {
      const label = createElement("label", { class: "text-sm text-gray-500 block" }); // Added block
      label.textContent = component.label;
      div.appendChild(label);
    }
    const img = createElement("img", { src: component.url, alt: component.altText, class: "w-full h-auto rounded-lg shadow-md object-cover transition-transform duration-300 hover:scale-105" });
    div.appendChild(img);
    return div;
  }

  // Function to render a Multiple Media component
  function renderMultipleMedia(component) {
    const div = createElement("div", { class: "my-6 animate-fade-in p-4" });
    if (component.label) {
        const label = createElement("label", { class: "text-sm text-gray-500 mb-3 block" });
        label.textContent = component.label;
        div.appendChild(label);
    }
    const gridDiv = createElement("div", { class: "grid grid-cols-2 md:grid-cols-3 gap-4" });
    component.items.forEach(item => {
      const img = createElement("img", { src: item.url, alt: item.altText, class: "w-full h-32 md:h-48 object-cover rounded-lg shadow-sm transition-transform duration-300 hover:scale-105 hover:shadow-lg" });
      gridDiv.appendChild(img);
    });
    div.appendChild(gridDiv);
    return div;
  }

  // Function to render a Collections component
  function renderCollections(component) {
    const section = createElement("section", { class: "my-12 py-8 animate-slide-in p-4" });
    const h2 = createElement("h2", { class: "text-4xl font-extrabold text-gray-900 mb-10 text-center" });
    h2.textContent = component.collectionLabel;
    section.appendChild(h2);

    const collection = window.collectionItems.find(c => c.collectionId === component.collectionId);
    if (collection) {
      const gridDiv = createElement("div", { class: "grid gap-8 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" });
      collection.items.forEach(item => {
          const cardDiv = createElement("div", { class: "bg-white rounded-xl shadow-xl p-8 transform hover:-translate-y-2 transition-all duration-400 ease-in-out border border-gray-200" });
          item.childComponents.forEach(childComponent => {
              let renderedComponent;
              switch (childComponent.type) {
                  case "Short Text":
                      renderedComponent = renderShortText(childComponent);
                      break;
                  case "Long Text":
                      renderedComponent = renderLongText(childComponent);
                      break;
                  case "Single Media":
                      renderedComponent = renderSingleMedia(childComponent);
                      break;
                  case "Multiple Media":
                      renderedComponent = renderMultipleMedia(childComponent);
                      break;
                  default:
                      renderedComponent = document.createTextNode(`Unsupported component type: ${childComponent.type}`);
                      break;
              }
              cardDiv.appendChild(renderedComponent);
          });
          gridDiv.appendChild(cardDiv);
      });
      section.appendChild(gridDiv);
    }
    return section;
  }

  // Function to render all components
  function renderComponents() {
    const app = document.getElementById("app");
    window.pageData.componentData.forEach(component => {
      let renderedComponent;
      switch (component.type) {
        case "Short Text":
          renderedComponent = renderShortText(component);
          break;
        case "Long Text":
          renderedComponent = renderLongText(component);
          break;
        case "Single Media":
          renderedComponent = renderSingleMedia(component);
          break;
        case "Multiple Media":
          renderedComponent = renderMultipleMedia(component);
          break;
        case "Collections":
          renderedComponent = renderCollections(component);
          break;
        default:
          renderedComponent = document.createTextNode(`Unsupported component type: ${component.type}`);
          break;
      }
      app.appendChild(renderedComponent);
    });
  }

  // Function to handle scroll animations
  function handleScrollAnimations() {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target); // Stop observing after animating once
        }
      });
    });

    const animatedElements = document.querySelectorAll('.animate-fade-in, .animate-slide-in');
    animatedElements.forEach((element) => {
      observer.observe(element);
    });
  }

  // Initial render
  renderHeader();
  renderComponents();
  handleScrollAnimations();
});